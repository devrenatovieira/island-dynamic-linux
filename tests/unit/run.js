// SPDX-License-Identifier: GPL-3.0-or-later
// Runs every tests/unit/*.test.js with gjs: `gjs -m tests/unit/run.js`.
// Each file exports `tests`, an object of name -> function.

import Gio from 'gi://Gio';
import System from 'system';

const dir = Gio.File.new_for_uri(import.meta.url).get_parent();
const files = [];
const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
for (let info; (info = en.next_file(null));) {
    if (info.get_name().endsWith('.test.js'))
        files.push(info.get_name());
}
files.sort();

let passed = 0, failed = 0;
for (const name of files) {
    const mod = await import(dir.get_child(name).get_uri());
    for (const [title, fn] of Object.entries(mod.tests ?? {})) {
        try {
            await fn();
            passed++;
        } catch (e) {
            failed++;
            print(`FAIL ${name} › ${title}: ${e.message}`);
        }
    }
}
print(`${passed} passed, ${failed} failed`);
System.exit(failed ? 1 : 0);
