'use strict';

const utils = require('@iobroker/adapter-core');
const { Strom, pruefeAdresse } = require('./lib/strom');
const { DATENPUNKTE, ORT_DATENPUNKTE, KANAELE, KNOEPFE, werte, Zuordnung } = require('./lib/daten');

class Needatrack extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'needatrack' });
        this.geraete = new Zuordnung('geraet', ['info']);
        this.orte = new Zuordnung('ort');
        // Objekte, die in diesem Lauf schon angelegt oder aktualisiert sind, mit ihrem Namen.
        this.angelegt = new Map();
        // Geräte dieser Verbindung und je Gerät die Orte, die es zuletzt hatte.
        this.aktuell = new Set();
        this.ortsliste = new Map();
        this.darfBefehle = false;
        this.on('ready', () => this.bereit().catch(err => this.log.error(err.message)));
        this.on('stateChange', (id, state) => this.geaendert(id, state));
        this.on('unload', fertig => {
            this.strom?.stopp();
            this.setState('info.connection', false, true, () => fertig());
        });
    }

    async bereit() {
        await this.setState('info.connection', false, true);
        const schluessel = String(this.config.schluessel || '').trim();
        if (!this.config.adresse || !schluessel) {
            this.log.warn('Bitte in den Einstellungen Adresse und Schlüssel eintragen.');
            return;
        }
        const adresse = pruefeAdresse(this.config.adresse);
        // Ein Schlüssel mit Umbruch oder Sonderzeichen ist falsch kopiert und wäre kein gültiger Header.
        if (!/^[\w-]+$/.test(schluessel)) {
            throw new Error('Der Schlüssel ist ungültig, bitte vollständig kopieren.');
        }
        await this.ladeZuordnung();
        this.strom = new Strom({
            adresse,
            schluessel,
            ereignis: (name, daten) => this.ereignis(name, daten),
            zustand: verbunden => this.setStateChanged('info.connection', verbunden, true),
            log: this.log,
            setTimeout: (fn, ms) => this.setTimeout(fn, ms),
            clearTimeout: t => this.clearTimeout(t),
        });
        this.strom.start();
    }

    /** Liest aus vorhandenen Objekten, welches Gerät und welcher Ort welchen Namen im Baum hat. */
    async ladeZuordnung() {
        for (const [id, o] of Object.entries(await this.getAdapterObjectsAsync())) {
            const teile = id.slice(this.namespace.length + 1).split('.');
            const server = o?.native?.id;
            if (typeof server !== 'string') {
                continue;
            }
            if (o.type === 'device' && teile.length === 1) {
                this.geraete.merke(server, teile[0]);
            } else if (o.type === 'channel' && teile.length === 3 && teile[1] === 'orte') {
                this.orte.merke(server, teile[2]);
                const liste = this.ortsliste.get(teile[0]) || new Set();
                this.ortsliste.set(teile[0], liste.add(teile[2]));
            }
        }
    }

    async ereignis(name, daten) {
        if (name === 'hello') {
            await this.hallo(daten);
        } else if (name === 'device') {
            await this.geraet(daten);
        }
    }

    async hallo(daten) {
        this.darfBefehle = !!daten.can_command;
        this.aktuell = new Set(daten.devices);
        const n = daten.devices.length;
        this.log.info(`Verbunden als „${daten.name}“, ${n} ${n === 1 ? 'Gerät' : 'Geräte'}`);
        // Von abgewählten Geräten kommt nichts mehr. Ihre Objekte bleiben für Aufzeichnungen und Skripte stehen, alte
        // Werte dürfen aber nicht wie aktuelle aussehen.
        for (const [id, k] of this.geraete.namen) {
            if (!this.aktuell.has(id)) {
                await this.leere(k, Object.keys(DATENPUNKTE).filter(d => d !== 'name'));
                await this.leereOrte(k, new Set());
            }
        }
    }

    async leere(basis, punkte) {
        for (const p of punkte) {
            if (await this.getObjectAsync(`${basis}.${p}`)) {
                await this.setStateChangedAsync(`${basis}.${p}`, null, true);
            }
        }
    }

    async leereOrte(k, behalten) {
        for (const o of this.ortsliste.get(k) || []) {
            if (!behalten.has(o)) {
                await this.leere(`${k}.orte.${o}`, Object.keys(ORT_DATENPUNKTE));
            }
        }
        this.ortsliste.set(k, behalten);
    }

    /** Legt ein Objekt an oder aktualisiert es. Namen von Datenpunkten, die der Nutzer geändert hat, bleiben. */
    async objekt(id, obj) {
        const stand = JSON.stringify(obj);
        if (this.angelegt.get(id) !== stand) {
            await this.extendObject(id, obj, obj.type === 'state' ? { preserve: { common: ['name'] } } : {});
            this.angelegt.set(id, stand);
        }
    }

    async geraet(g) {
        const k = this.geraete.hole(g.id, g.name);
        await this.objekt(k, {
            type: 'device',
            common: { name: g.name, statusStates: { onlineId: `${this.namespace}.${k}.online` } },
            native: { id: g.id },
        });
        for (const [id, name] of Object.entries(KANAELE)) {
            await this.objekt(`${k}.${id}`, { type: 'channel', common: { name }, native: {} });
        }
        for (const [id, common] of Object.entries(DATENPUNKTE)) {
            await this.objekt(`${k}.${id}`, zustand(common));
        }
        await this.knoepfe(k);

        const orte = new Set();
        for (const o of g.places || []) {
            const ort = this.orte.hole(o.id, o.name);
            orte.add(ort);
            await this.objekt(`${k}.orte.${ort}`, { type: 'channel', common: { name: o.name }, native: { id: o.id } });
            for (const [id, common] of Object.entries(ORT_DATENPUNKTE)) {
                await this.objekt(`${k}.orte.${ort}.${id}`, zustand(common));
            }
            await this.setStateChangedAsync(`${k}.orte.${ort}.seit`, o.since ?? null, true);
            await this.setStateChangedAsync(`${k}.orte.${ort}.anwesend`, o.inside, true);
        }
        await this.leereOrte(k, orte);
        for (const [id, wert] of Object.entries(werte(g, this.config.ortAnwesend || ''))) {
            await this.setStateChangedAsync(`${k}.${id}`, wert, true);
        }
    }

    /** Die Knöpfe gibt es nur, solange die Anbindung starten und stoppen darf. */
    async knoepfe(k) {
        for (const [id, { name }] of Object.entries(KNOEPFE)) {
            const voll = `${k}.${id}`;
            if (this.darfBefehle) {
                await this.objekt(voll, {
                    type: 'state',
                    common: { name, type: 'boolean', role: 'button', read: false, write: true },
                    native: {},
                });
                await this.subscribeStatesAsync(voll);
            } else if (await this.getObjectAsync(voll)) {
                await this.delObjectAsync(voll);
                this.angelegt.delete(voll);
            }
        }
    }

    async geaendert(id, state) {
        if (!state || state.ack || !state.val) {
            return;
        }
        const [k, knopf] = id.slice(this.namespace.length + 1).split('.');
        const server = [...this.geraete.namen].find(([, name]) => name === k)?.[0];
        if (!server || !KNOEPFE[knopf] || !this.strom) {
            return;
        }
        try {
            await this.strom.befehl(server, KNOEPFE[knopf].art);
            await this.setState(id, true, true);
            this.log.info(`Befehl „${knopf}“ für ${k} übergeben`);
        } catch (err) {
            this.log.warn(`Befehl „${knopf}“ für ${k} nicht möglich: ${err.message}`);
        }
    }
}

function zustand(common) {
    return { type: 'state', common: { read: true, write: false, ...common }, native: {} };
}

if (require.main !== module) {
    module.exports = options => new Needatrack(options);
} else {
    new Needatrack();
}
