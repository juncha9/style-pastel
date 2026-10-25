// Mock API measurements exclude VS Code IPC/rendering and the real debounce wait.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { createEnvironment, root } = require('./helpers.cjs');

const args = process.argv.slice(2);
const worker = args.indexOf('--worker');
if (worker >= 0) {
    const ref = args[worker + 1];
    const singleLine = args[worker + 2] === 'single-line';
    const readSource = ref === 'working-tree' ? undefined : filename => execFileSync('git', [
        'show', ref + ':' + path.relative(root, filename).replaceAll('\\', '/'),
    ], { cwd: root, encoding: 'utf8' });
    const env = createEnvironment(readSource);
    const { HighlightManager } = env.load('src/_app/highlight-manager.ts');
    const row = '<div style="display:flex; padding:16px; margin:8px; width:100px; color:red; background:var(--brand); opacity:0.5; cursor:pointer"></div>';
    const doc = env.document(Array(10000).fill(row).join(singleLine ? '' : '\n'));
    const editor = env.editor(doc, 0, singleLine ? 0 : 39);
    env.setEditors([editor]);
    const manager = new HighlightManager();
    global.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    manager.register({ subscriptions: [], extensionMode: 1 });
    global.gc();
    const retainedMiB = (process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024;
    const initialRanges = editor.ranges().length;
    const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const cases = [];
    for (const kind of ['equal-length value', 'length-changing value', 'three-edit burst', 'property edit']) {
        const times = [];
        const allocations = [];
        for (let i = 0; i < 20; i++) {
            const edits = [];
            // Prepare mock document updates outside the measured extension work.
            if (kind === 'property edit') {
                const property = i % 2 === 0 ? 'padding' : 'paddingTop';
                edits.push(env.edit(doc, doc.text.indexOf(property), property.length, i % 2 === 0 ? 'paddingTop' : 'padding'));
            } else {
                const at = doc.text.indexOf('padding:') + 'padding:'.length;
                const value = /[0-9]+/.exec(doc.text.slice(at))[0];
                const next = kind === 'equal-length value' ? (i % 2 === 0 ? '24' : '16') : (i % 2 === 0 ? '128' : '16');
                edits.push(env.edit(doc, at, value.length, next));
                if (kind === 'three-edit burst') {
                    edits.push(env.edit(doc, at + next.length, 0, '0'));
                    edits.push(env.edit(doc, at + next.length, 1, ''));
                }
            }
            const count = env.counts.ranges;
            const start = performance.now();
            // Events must carry the successive versions observed by a real listener.
            const latestVersion = doc.version;
            for (const entry of edits) {
                doc.version = entry.version;
                env.emit('change', { document: doc, contentChanges: [entry.change] });
            }
            doc.version = latestVersion;
            env.clock.tick(150);
            if (i >= 5) {
                times.push(performance.now() - start);
                allocations.push(env.counts.ranges - count);
            }
        }
        cases.push({ kind, medianMs: +median(times).toFixed(3), ranges: median(allocations) });
    }
    env.setEditors([]);
    const cachesWhenHidden = manager.tokenStore.cache.has(doc);
    manager.dispose();
    process.stdout.write(JSON.stringify({ ref, layout: singleLine ? 'single-line' : 'multiline', initialRanges,
        retainedMiB: +retainedMiB.toFixed(2), cachesWhenHidden, cases }));
} else {
    const baselineAt = args.indexOf('--baseline');
    if (baselineAt >= 0 && !args[baselineAt + 1]) throw new Error('--baseline requires a git ref');
    const refs = baselineAt >= 0 ? [args[baselineAt + 1], 'working-tree'] : ['working-tree'];
    console.log('Node ' + process.version + '; mock API; 10,000 rows / 80,000 declarations; 40 visible lines.');
    console.log('Retained heap is an approximate post-GC delta in a fresh process; excludes mock document storage, VS Code IPC/rendering.');
    for (const layout of ['multiline', 'single-line']) {
        for (const ref of refs) {
            const result = JSON.parse(execFileSync(process.execPath, ['--expose-gc', __filename, '--worker', ref, layout],
                { cwd: root, encoding: 'utf8' }));
            console.log(`\n${ref} / ${layout}: ${result.initialRanges.toLocaleString()} initial ranges; ~${result.retainedMiB} MiB retained; hidden cache: ${result.cachesWhenHidden}`);
            console.table(result.cases);
        }
    }
}
