'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Strom, Zerleger, pruefeAdresse, warteMs } = require('../lib/strom');

test('Ereignisse über beliebige Stücke verteilt', () => {
    const roh = Buffer.from('event: hello\ndata: {"name":"Größe"}\n\n:\n\nevent: device\r\ndata: {"a":1}\r\n\r\n');
    for (let n = 1; n <= roh.length; n++) {
        const z = new Zerleger();
        const alle = [];
        for (let i = 0; i < roh.length; i += n) {
            alle.push(...z.lies(roh.subarray(i, i + n)));
        }
        assert.deepEqual(alle, [
            { name: 'hello', daten: { name: 'Größe' } },
            { name: 'device', daten: { a: 1 } },
        ]);
    }
    assert.throws(() => new Zerleger().lies(Buffer.alloc((1 << 20) + 1, 97)));
});

test('Adresse: unverschlüsselt nur im eigenen Netz', () => {
    assert.equal(pruefeAdresse(' https://tracking.example.org/ '), 'https://tracking.example.org');
    for (const gut of ['http://localhost:8080', 'http://192.168.1.5:8080', 'http://172.20.0.2', 'http://tk-server:8080']) {
        assert.equal(pruefeAdresse(gut), gut);
    }
    for (const schlecht of ['', 'tracking.example.org', 'http://example.org', 'http://172.32.0.1', 'ftp://localhost', 'https://a:b@example.org']) {
        assert.throws(() => pruefeAdresse(schlecht), schlecht);
    }
});

test('Wartezeit wächst und bleibt begrenzt', () => {
    assert.equal(warteMs(0, 0.5), 5000);
    assert.equal(warteMs(2, 0.5), 20000);
    assert.ok(warteMs(50, 1) <= 375000);
});

/** Startet einen Server und einen Strom. Wartezeiten sind auf Millisekunden verkürzt und werden mitgeschrieben. */
async function umgebung(t, antwort) {
    let anfragen = 0;
    const server = http.createServer((req, res) => antwort(req, res, ++anfragen));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const u = { ereignisse: [], zustaende: [], log: [], warten: [] };
    const melde = stufe => text => u.log.push(`${stufe}: ${text}`);
    u.strom = new Strom({
        adresse: `http://127.0.0.1:${server.address().port}`,
        schluessel: 'geheim',
        ereignis: async (name, daten) => void u.ereignisse.push([name, daten]),
        zustand: v => u.zustaende.push(v),
        log: { debug: melde('debug'), info: melde('info'), warn: melde('warn'), error: melde('error') },
        setTimeout: (fn, ms) => {
            if (ms === 70000) {
                return undefined;
            }
            u.warten.push(ms);
            return setTimeout(fn, 5);
        },
    });
    t.after(() => {
        u.strom.stopp();
        server.closeAllConnections();
        server.close();
    });
    u.bis = async bedingung => {
        for (let i = 0; i < 400 && !bedingung(); i++) {
            await new Promise(r => setTimeout(r, 5));
        }
        assert.ok(bedingung(), JSON.stringify(u.log));
    };
    return u;
}

const SSE = { 'Content-Type': 'text/event-stream' };

test('Verbinden, Abschied mit Wartezeit, neu verbinden', async t => {
    const u = await umgebung(t, (req, res, n) => {
        assert.equal(req.headers.authorization, 'Bearer geheim');
        assert.equal(req.headers['accept-encoding'], 'identity');
        assert.equal(req.url, '/v1/integration/events');
        res.writeHead(200, SSE);
        res.write(`event: hello\ndata: {"n":${n}}\n\n`);
        if (n === 1) {
            res.end('event: bye\ndata: {"reason":"changed","retry_ms":1500}\n\n');
        }
    });
    u.strom.start();
    await u.bis(() => u.ereignisse.length === 2);
    assert.deepEqual(u.ereignisse, [['hello', { n: 1 }], ['hello', { n: 2 }]]);
    await u.bis(() => u.zustaende.length === 3);
    assert.deepEqual(u.zustaende, [true, false, true]);
    assert.deepEqual(u.warten, [1500]);
});

test('Falscher Schlüssel: eine Fehlermeldung, dann lange Pause', async t => {
    const u = await umgebung(t, (req, res) => res.writeHead(401).end('{}'));
    u.strom.start();
    await u.bis(() => u.warten.length === 3);
    assert.equal(u.log.filter(l => l.startsWith('error')).length, 1);
    assert.ok(u.warten.every(w => w === 1800000));
    assert.ok(!u.log.join().includes('geheim'));
});

test('Weiterleitung und fremde Antworten bekommen keinen Schlüssel und gelten als Fehler', async t => {
    const pfade = [];
    const u = await umgebung(t, (req, res, n) => {
        pfade.push(req.url);
        if (n === 1) {
            res.writeHead(302, { Location: '/anders' }).end();
        } else if (n === 2) {
            res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>');
        } else {
            res.writeHead(503, { 'Retry-After': '30' }).end('{}');
        }
    });
    u.strom.start();
    await u.bis(() => u.warten.length === 3);
    assert.ok(!pfade.includes('/anders'));
    assert.equal(u.warten[2], 30000);
    assert.deepEqual(u.ereignisse, []);
    assert.ok(!u.zustaende.includes(true));
});

test('Kaputtes JSON beendet die Verbindung, danach geht es weiter', async t => {
    const u = await umgebung(t, (req, res, n) => {
        res.writeHead(200, SSE);
        res.write(n === 1 ? 'event: hello\ndata: {kaputt\n\n' : 'event: hello\ndata: {}\n\n');
    });
    u.strom.start();
    await u.bis(() => u.zustaende.includes(true));
    assert.ok(u.log.some(l => l.startsWith('warn')));
});

test('Befehle', async t => {
    const gesehen = [];
    const u = await umgebung(t, (req, res) => {
        let body = '';
        req.on('data', d => (body += d)).on('end', () => {
            gesehen.push([req.method, req.url, body]);
            const ok = body.includes('start');
            res.writeHead(ok ? 201 : 403, { 'Content-Type': 'application/json' }).end(ok ? '{"id":1}' : '{"error":"forbidden"}');
        });
    });
    await u.strom.befehl('ab12', 'start');
    assert.deepEqual(gesehen[0], ['POST', '/v1/integration/devices/ab12/commands', '{"kind":"start"}']);
    await assert.rejects(u.strom.befehl('ab12', 'stop'), /darf nicht/);
});
