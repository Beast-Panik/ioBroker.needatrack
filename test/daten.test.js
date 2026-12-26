'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DATENPUNKTE, werte, kennung, Zuordnung } = require('../lib/daten');

const STAND = {
    id: 'ab',
    name: 'Handy',
    status: 'moving',
    position: { time: 1000, lat: 52.5, lon: 13.4, accuracy: 6, altitude: null, speed: 42.1, course: 90 },
    battery: 76,
    charging: false,
    address: { text: 'Hauptstraße 1, Berlin', street: 'Hauptstraße', number: '1', suburb: 'Mitte', place: 'Berlin' },
    trip: { id: 'cd', title: 'Heimweg', started: 500 },
    route: { destination: 'Zuhause', eta: 9000, uncertain: false, remain_s: 95, remain_m: 1234, arrived: false },
    places: [
        { id: '1', name: 'Zuhause', inside: false, since: 400 },
        { id: '2', name: 'Arbeit', inside: true, since: null },
    ],
};

test('Werte decken genau die Datenpunkte ab, mit passendem Typ', () => {
    for (const g of [STAND, { id: 'x', name: 'Neu', status: '', places: [] }]) {
        const w = werte(g, 'zuhause ');
        assert.deepEqual(Object.keys(w), Object.keys(DATENPUNKTE));
        for (const [id, wert] of Object.entries(w)) {
            assert.ok(wert === null || typeof wert === DATENPUNKTE[id].type, `${id}: ${wert}`);
        }
    }
});

test('Stand eines fahrenden Geräts', () => {
    const w = werte(STAND, 'zuhause ');
    assert.equal(w.status, 'faehrt');
    assert.equal(w.online, true);
    assert.equal(w.position, '52.5;13.4');
    assert.equal(w.hoehe, null);
    assert.equal(w.anwesend, false);
    assert.equal(w.ort, 'Arbeit');
    assert.equal(w['route.restzeit'], 2);
    assert.equal(w['route.restweg'], 1.2);
    assert.equal(w['fahrt.aktiv'], true);
});

test('Gerät ohne Position, Ort für Anwesenheit fehlt', () => {
    const w = werte({ id: 'x', name: 'Neu', status: '', position: null, places: [] }, 'Zuhause');
    assert.equal(w.status, null);
    assert.equal(w.online, null);
    assert.equal(w.position, null);
    assert.equal(w.anwesend, null);
    assert.equal(w['adresse.text'], '');
});

test('Kennungen sind gültig, eindeutig und bleiben beim Umbenennen', () => {
    assert.equal(kennung('Omas Größe 2!', 'x'), 'omas_groesse_2');
    assert.equal(kennung('Café', 'x'), 'cafe');
    assert.equal(kennung('🚗', 'geraet'), 'geraet');
    const z = new Zuordnung('geraet', ['info']);
    assert.equal(z.hole('1', 'Handy'), 'handy');
    assert.equal(z.hole('2', 'handy'), 'handy_2');
    assert.equal(z.hole('1', 'Neuer Name'), 'handy');
    assert.equal(z.hole('3', 'Info'), 'info_2');
});
