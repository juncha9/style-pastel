const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const { createEnvironment, root } = require('./helpers.cjs');

function setup(t, text, first = 0, last = 39) {
    const env = createEnvironment();
    env.doc = env.document(text);
    env.makeEditor = env.editor;
    env.editor = env.editor(env.doc, first, last);
    env.setEditors([env.editor]);
    const { HighlightManager } = env.load('src/_app/highlight-manager.ts');
    env.manager = new HighlightManager();
    env.manager.register({ subscriptions: [], extensionMode: 1 });
    t.after(() => env.manager.dispose());
    return env;
}

function change(env, offset, length, text) {
    const entry = env.edit(env.doc, offset, length, text);
    env.emit('change', { document: env.doc, contentChanges: [entry.change] });
    return entry;
}

const row = '<div style="padding: 16px; color: red; --brand: blue; background: var(--brand)"></div>';

test('viewport allocations stay bounded and scrolling within the margin reuses the paint', t => {
    const env = setup(t, Array(10000).fill(row).join('\n'));
    assert.equal(env.doc.reads, 1);
    assert.equal(env.editor.ranges().length, 60 * 5);
    assert.ok(env.editor.ranges().every(range => range.end.line < 60));
    const calls = env.editor.calls;
    const ranges = env.counts.ranges;
    env.scroll(env.editor, 10, 49);
    assert.equal(env.editor.calls, calls);
    assert.equal(env.counts.ranges, ranges + 1); // Only the mock viewport event.
    env.scroll(env.editor, 500, 539);
    assert.equal(env.doc.reads, 1);
    assert.equal(env.editor.ranges().length, 80 * 5);
    assert.ok(env.editor.ranges().every(range => range.start.line >= 480 && range.end.line < 560));
});

test('split editors share a parse and debounce, while painting their own viewports', t => {
    const env = setup(t, Array(200).fill(row).join('\n'));
    const split = env.vscode.window.visibleTextEditors[0];
    const second = env.makeEditor(env.doc, 100, 119);
    env.setEditors([split, second]);
    assert.equal(env.doc.reads, 1);
    const calls = [split.calls, second.calls];
    change(env, env.doc.text.indexOf('padding'), 7, 'margin');
    assert.equal(env.clock.tasks.size, 1);
    env.clock.tick(150);
    assert.equal(env.doc.reads, 2);
    assert.ok(split.calls > calls[0] && second.calls > calls[1]);
    assert.ok(second.ranges().every(range => range.start.line >= 80));
    env.setEditors([second]);
    assert.equal(split.ranges().length, 0);
    assert.equal(env.manager.tokenStore.cache.has(env.doc), true);
});

test('scrolling during a pending edit preserves debounce and uses the latest viewport', t => {
    const env = setup(t, Array(200).fill(row).join('\n'));
    change(env, env.doc.text.indexOf('16px'), 2, '24');
    const calls = env.editor.calls;
    env.scroll(env.editor, 100, 119);
    assert.equal(env.editor.calls, calls);
    assert.equal(env.clock.tasks.size, 1);
    env.clock.tick(150);
    assert.equal(env.doc.reads, 1);
    assert.ok(env.editor.ranges().every(range => range.start.line >= 80));
});

test('hidden, closed and disabled documents release tokens and pending timers', t => {
    for (const action of ['hide', 'close', 'disable', 'dispose']) {
        const env = setup(t, row);
        change(env, env.doc.text.indexOf('16px'), 2, '24');
        if (action === 'hide') env.setEditors([]);
        if (action === 'close') {
            env.doc.isClosed = true;
            env.emit('close', env.doc);
        }
        if (action === 'disable') env.setEnabled(false);
        if (action === 'dispose') env.manager.dispose();
        assert.equal(env.clock.tasks.size, 0, action);
        assert.equal(env.manager.tokenStore.cache.has(env.doc), false, action);
        const reads = env.doc.reads;
        env.clock.tick(1000);
        assert.equal(env.doc.reads, reads, action);
        if (action === 'hide') env.setEditors([env.editor]);
        if (action === 'disable') env.setEnabled(true);
        if (action === 'hide' || action === 'disable') {
            assert.equal(env.doc.reads, reads + 1);
            assert.ok(env.editor.ranges().length > 0);
        }
    }
});

test('unsupported and disabled edits schedule nothing; language changes can resume highlighting', t => {
    const env = setup(t, row);
    env.setEnabled(false);
    change(env, 0, 0, ' ');
    assert.equal(env.clock.tasks.size, 0);
    env.setEnabled(true);
    env.emit('close', env.doc);
    env.doc.languageId = 'plaintext';
    env.emit('open', env.doc);
    assert.equal(env.editor.ranges().length, 0);
    change(env, 0, 0, ' ');
    assert.equal(env.clock.tasks.size, 0);
    env.doc.languageId = 'html';
    env.emit('open', env.doc);
    assert.equal(env.editor.ranges().length, 5);
    env.emit('change', { document: env.doc, contentChanges: [] });
    assert.equal(env.clock.tasks.size, 0);
});

test('safe value bursts use no document text read and preserve the full parse', () => {
    for (const text of [row, '<div style={{ paddingTop: 16, opacity: 0.5, color: "red" }} />']) {
        const env = createEnvironment();
        const { TokenStore } = env.load('src/_app/token-store.ts');
        const { extractStyleTokens } = env.load('src/_libs/index.ts');
        const store = new TokenStore();
        const doc = env.document(text);
        const before = store.getOrExtract(doc);
        const at = doc.text.indexOf('16');
        const pending = [env.edit(doc, at, 2, '24'), env.edit(doc, at + 2, 0, '0'), env.edit(doc, at + 2, 1, '')];
        const after = store.getOrExtract(doc, pending);
        assert.deepEqual(after, extractStyleTokens(doc.text));
        assert.equal(doc.reads, 1);
        assert.strictEqual(after[1], before[1]);
        assert.equal(Object.hasOwn(store.cache.get(doc), 'text'), false);
        assert.strictEqual(store.getOrExtract(doc), after);
    }
});

test('length-changing value edits shift offsets once, including custom properties', () => {
    const env = createEnvironment();
    const { TokenStore } = env.load('src/_app/token-store.ts');
    const { extractStyleTokens } = env.load('src/_libs/index.ts');
    const store = new TokenStore();
    const doc = env.document(row);
    store.getOrExtract(doc);
    const at = doc.text.indexOf('16px');
    const pending = [env.edit(doc, at, 2, '128'), env.edit(doc, at + 3, 0, '0')];
    assert.deepEqual(store.getOrExtract(doc, pending), extractStyleTokens(doc.text));
    assert.equal(doc.reads, 1);
});

test('editing every source offset agrees with a full parse across strings, JSX, newlines and syntax changes', () => {
    const env = createEnvironment();
    const { TokenStore } = env.load('src/_app/token-store.ts');
    const { extractStyleTokens } = env.load('src/_libs/index.ts');
    const sources = [row, '<div style={{ paddingTop: 16, "--brand": "red", color: fn({x: 1}) }} />',
        '<div style="\n' + Array(20).fill('padding: 16px;').join('\n') + '\ncolor: red" />',
        '<div style={{\n' + Array(20).fill('paddingTop: 16,').join('\n') + '\ncolor: "red" }} />',
        '<div style={`padding: 16px; color: red`} />'];
    for (const source of sources) {
        for (let at = 0; at <= source.length; at++) {
            for (const inserted of ['x', '', ';', ',', ':', '"', '`', '${x}', '\n', '\r', '/*', '}']) {
                const doc = env.document(source);
                const store = new TokenStore();
                store.getOrExtract(doc);
                const entry = env.edit(doc, at, Math.min(1, source.length - at), inserted);
                assert.deepEqual(store.getOrExtract(doc, [entry]), extractStyleTokens(doc.text), `${at}: ${inserted}`);
            }
        }
    }
});

test('missed versions and edits across declarations fall back to full parsing', () => {
    const env = createEnvironment();
    const { TokenStore } = env.load('src/_app/token-store.ts');
    const { extractStyleTokens } = env.load('src/_libs/index.ts');
    const store = new TokenStore();
    const doc = env.document(row);
    store.getOrExtract(doc);
    env.edit(doc, 0, 0, ' ');
    const entry = env.edit(doc, doc.text.indexOf('red'), 3, 'blue');
    assert.deepEqual(store.getOrExtract(doc, [entry]), extractStyleTokens(doc.text));
    assert.equal(doc.reads, 2);
    const pending = [env.edit(doc, doc.text.indexOf('16px'), 2, '24'), env.edit(doc, doc.text.indexOf('blue'), 4, 'red')];
    assert.deepEqual(store.getOrExtract(doc, pending), extractStyleTokens(doc.text));
    assert.equal(doc.reads, 3);
});

test('scheduler bounds retained change data, including long typing and paste events', () => {
    const env = createEnvironment();
    const { RefreshScheduler } = env.load('src/_app/refresh-scheduler.ts');
    const { MAX_PENDING_CHANGES, MAX_PENDING_CHARACTERS } = env.load('src/_defs/index.ts');
    const received = [];
    const scheduler = new RefreshScheduler((...args) => received.push(args));
    const doc = env.document('');
    for (let i = 0; i < 100; i++) {
        scheduler.schedule(doc, [env.edit(doc, 0, 0, 'x').change]);
        const pending = scheduler.pending.get(doc);
        assert.ok((pending.changes?.length ?? 0) <= MAX_PENDING_CHANGES);
        assert.ok(pending.characters <= MAX_PENDING_CHARACTERS);
        assert.equal(env.clock.tasks.size, 1);
        env.clock.tick(100);
    }
    assert.equal(received.length, 0);
    env.clock.tick(150);
    assert.equal(received.length, 1);
    assert.equal(received[0][1], undefined);
    scheduler.schedule(doc, [env.edit(doc, 0, 0, 'x'.repeat(100000)).change]);
    assert.equal(scheduler.pending.get(doc).changes, undefined);
    scheduler.dispose();
    assert.equal(env.clock.tasks.size, 0);
});

test('oversized documents are skipped before getText and resume when shrunk', t => {
    const { MAX_DOCUMENT_CHARACTERS } = createEnvironment().load('src/_defs/index.ts');
    const env = setup(t, row + ' '.repeat(MAX_DOCUMENT_CHARACTERS));
    assert.equal(env.doc.reads, 0);
    assert.equal(env.editor.ranges().length, 0);
    change(env, row.length, MAX_DOCUMENT_CHARACTERS, '');
    env.clock.tick(150);
    assert.equal(env.doc.reads, 1);
    assert.equal(env.editor.ranges().length, 5);
});

test('token cap applies inside both one string and one object; smaller versions recover', () => {
    const env = createEnvironment();
    const { MAX_STYLE_TOKENS } = env.load('src/_defs/index.ts');
    const { extractStyleTokens } = env.load('src/_libs/index.ts');
    assert.equal(extractStyleTokens('<i style="' + 'a:0;'.repeat(MAX_STYLE_TOKENS) + '"/>').length, MAX_STYLE_TOKENS);
    assert.deepEqual(extractStyleTokens('<i style="' + 'a:0;'.repeat(MAX_STYLE_TOKENS + 1) + '"/>'), []);
    assert.deepEqual(extractStyleTokens('<i style={{' + 'a:0,'.repeat(MAX_STYLE_TOKENS + 1) + '}}/>'), []);
    const { TokenStore } = env.load('src/_app/token-store.ts');
    const store = new TokenStore();
    const doc = env.document('<i style="' + 'a:0;'.repeat(MAX_STYLE_TOKENS + 1) + '"/>');
    assert.deepEqual(store.getOrExtract(doc), []);
    const entry = env.edit(doc, 10, 4, '');
    assert.equal(store.getOrExtract(doc, [entry]).length, MAX_STYLE_TOKENS);
});

test('decoration cap prioritizes visible lines and covers references within a single declaration', t => {
    const dense = '<i style="' + 'color:red;'.repeat(4100) + '"/>';
    const env = setup(t, dense + '\n' + row + '\n' + dense, 1, 1);
    assert.equal(env.editor.ranges().length, 4000);
    assert.equal(env.editor.ranges().filter(range => range.start.line === 1).length, 5);
    const calls = env.editor.calls;
    env.scroll(env.editor, 2, 2);
    assert.ok(env.editor.calls > calls);
    assert.ok(env.editor.ranges().every(range => range.start.line === 2));
    const refs = setup(t, '<i style="color:' + 'var(--brand) '.repeat(5000) + '"/>');
    assert.equal(refs.editor.ranges().length, 4000);
});

test('disjoint viewports and multiline declarations select sorted overlapping tokens only once', () => {
    const env = createEnvironment();
    const { visibleTokens, visibleWindows } = env.load('src/_app/visible-tokens.ts');
    const tokens = [{ start: 0, end: 100 }, { start: 120, end: 140 }, { start: 200, end: 220 }];
    assert.deepEqual([...visibleTokens(tokens, [{ start: 10, end: 20 }, { start: 50, end: 60 }, { start: 130, end: 210 }])], tokens);
    const doc = env.document(Array(100).fill(row).join('\n'));
    const editor = env.editor(doc);
    editor.visibleRanges = [new env.vscode.Range(new env.vscode.Position(80, 0), new env.vscode.Position(85, 0)),
        new env.vscode.Range(new env.vscode.Position(10, 0), new env.vscode.Position(15, 0))];
    const windows = visibleWindows(editor, 0);
    assert.equal(windows.length, 2);
    assert.ok(windows[0].end < windows[1].start);
});

test('multiline values budget visible references first and never decorate outside the margin', t => {
    const source = '<i style="background: linear-gradient(\n'
        + Array(100).fill('var(--brand), '.repeat(100)).join('\n') + '\nred)"/>';
    const env = setup(t, source, 50, 50);
    const ranges = env.editor.ranges();
    assert.equal(ranges.length, 4000);
    assert.equal(ranges.filter(range => range.start.line === 50).length, 100);
    assert.ok(ranges.every(range => range.start.line >= 30 && range.end.line <= 70));
    env.scroll(env.editor, 90, 90);
    assert.equal(env.editor.ranges().filter(range => range.start.line === 90).length, 100);
    assert.ok(env.editor.ranges().every(range => range.start.line >= 70));
});

test('CR, LF and CRLF documents use the document API for decoration positions', t => {
    for (const newline of ['\r', '\n', '\r\n']) {
        const env = setup(t, [row, row, row].join(newline));
        assert.deepEqual([...new Set(env.editor.ranges().map(range => range.start.line))].sort(), [0, 1, 2]);
        assert.equal(env.editor.ranges().length, 15);
    }
});

test('all checked-in samples preserve extraction results from the pre-optimization parser', () => {
    const env = createEnvironment();
    const currentParse = env.load('src/_libs/index.ts').extractStyleTokens;
    const { samples } = require('./fixtures/sample-digests.json');
    for (const filename of fs.readdirSync(path.join(root, 'samples')).filter(name => name !== 'README.md')) {
        const source = fs.readFileSync(path.join(root, 'samples', filename), 'utf8').replaceAll('\r\n', '\n');
        const tokens = currentParse(source);
        assert.deepEqual({ count: tokens.length, sha256: createHash('sha256').update(JSON.stringify(tokens)).digest('hex') }, samples[filename], filename);
    }
});
