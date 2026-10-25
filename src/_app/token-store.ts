import * as vscode from 'vscode';
import { StyleToken } from '../_types';
import { MAX_DOCUMENT_CHARACTERS, MAX_PENDING_CHANGES } from '../_defs';
import { extractStyleTokens } from '../_libs';
import type { SingleChange } from './refresh-scheduler';

interface DocCache {
    readonly version: number;
    readonly tokens: readonly StyleToken[];
}

// Only plain values can be changed without revisiting CSS/JS literal boundaries.
// Property edits, quotes, comments, expressions and separators require a full parse.
const SIMPLE_DECLARATION = /^[A-Za-z_$-][A-Za-z0-9_$-]*\s*:\s*[A-Za-z0-9_#.%+ -]+$/;
const UNSAFE_EDIT_CHAR = /[^A-Za-z0-9_#.%+-]/;

export class TokenStore {
    private cache = new WeakMap<vscode.TextDocument, DocCache>();

    getOrExtract(document: vscode.TextDocument, pending?: readonly SingleChange[]): readonly StyleToken[] {
        const cached = this.cache.get(document);
        if (cached?.version === document.version) return cached.tokens;

        // Avoid reading oversized documents, and remember skipped versions too.
        const length = document.offsetAt(new vscode.Position(document.lineCount, 0));
        let tokens: readonly StyleToken[] = [];
        if (length <= MAX_DOCUMENT_CHARACTERS) {
            const contiguous = cached != null && pending != null && pending.length > 0
                && pending.length <= MAX_PENDING_CHANGES
                && pending[pending.length - 1].version === document.version
                && pending.every((entry, index) => entry.version === cached.version + index + 1);
            tokens = contiguous
                ? this.tryUpdateValue(cached.tokens, pending) ?? extractStyleTokens(document.getText())
                : extractStyleTokens(document.getText());
        }
        this.cache.set(document, { version: document.version, tokens });
        return tokens;
    }

    delete(document: vscode.TextDocument): void {
        this.cache.delete(document);
    }

    clear(): void {
        this.cache = new WeakMap();
    }

    private tryUpdateValue(tokens: readonly StyleToken[], changes: readonly SingleChange[]): StyleToken[] | null {
        const start = changes[0].change.rangeOffset;
        let lo = 0;
        let hi = tokens.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (tokens[mid].end < start) lo = mid + 1;
            else hi = mid;
        }
        const token = tokens[lo];
        if (token == null || !SIMPLE_DECLARATION.test(token.raw)) return null;
        const valueStart = token.raw.indexOf(':') + 1;
        let raw = token.raw;
        for (const { change } of changes) {
            if (change.range.start.line !== change.range.end.line || UNSAFE_EDIT_CHAR.test(change.text)) return null;
            const relativeStart = change.rangeOffset - token.start;
            const relativeEnd = relativeStart + change.rangeLength;
            if (relativeStart < valueStart || relativeEnd > raw.length
                || UNSAFE_EDIT_CHAR.test(raw.slice(relativeStart, relativeEnd))) return null;
            raw = raw.slice(0, relativeStart) + change.text + raw.slice(relativeEnd);
            // The full parser trims trailing whitespace; retain that exact boundary.
            if (!SIMPLE_DECLARATION.test(raw) || /\s$/.test(raw)) return null;
        }

        const delta = raw.length - token.raw.length;
        const updated = tokens.slice();
        updated[lo] = { ...token, end: token.end + delta, raw };
        // Apply a burst once. Equal-length edits reuse all unaffected token objects.
        if (delta !== 0) {
            for (let i = lo + 1; i < updated.length; i++) {
                const t = updated[i];
                updated[i] = {
                    ...t, start: t.start + delta, end: t.end + delta,
                    anchorStart: t.anchorStart + delta, anchorEnd: t.anchorEnd + delta,
                };
            }
        }
        return updated;
    }
}
