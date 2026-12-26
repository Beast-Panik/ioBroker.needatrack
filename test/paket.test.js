'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const paket = require('../package.json');
const io = require('../io-package.json');
const seite = require('../admin/jsonConfig.json');

test('Versionen und Neuigkeiten passen zusammen', () => {
    assert.equal(paket.version, io.common.version);
    assert.ok(io.common.news[paket.version]);
});

test('Einstellungen: jedes Feld hat einen Vorgabewert, jeder Text eine Übersetzung, der Schlüssel ist geschützt', () => {
    const felder = Object.keys(seite.items).filter(k => seite.items[k].type !== 'staticText');
    assert.deepEqual(felder.sort(), Object.keys(io.native).sort());
    assert.ok(io.encryptedNative.includes('schluessel') && io.protectedNative.includes('schluessel'));
    for (const sprache of ['de', 'en']) {
        const texte = require(`../admin/i18n/${sprache}/translations.json`);
        for (const e of Object.values(seite.items)) {
            for (const k of [e.text, e.label, e.help, e.validatorErrorText].filter(Boolean)) {
                assert.ok(texte[k], `${sprache}: ${k}`);
            }
        }
    }
});
