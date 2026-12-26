'use strict';
// Übersetzt den Stand eines Geräts vom Server in Datenpunkte.

const STATUS = {
    moving: 'faehrt',
    stopped: 'steht',
    offline: 'offline',
    off_route: 'abseits',
    arrived: 'angekommen',
};
const STATUS_TEXTE = {
    faehrt: 'fährt',
    steht: 'steht',
    offline: 'offline',
    abseits: 'abseits der Route',
    angekommen: 'angekommen',
};

/** Kanäle unter einem Gerät: Kennung, Name. */
const KANAELE = {
    adresse: { de: 'Adresse', en: 'Address' },
    fahrt: { de: 'Fahrt', en: 'Trip' },
    route: { de: 'Route', en: 'Route' },
    orte: { de: 'Orte', en: 'Places' },
};

const text = (de, en, role = 'text') => ({ name: { de, en }, type: 'string', role });
const zahl = (de, en, role, unit) => ({ name: { de, en }, type: 'number', role, ...(unit ? { unit } : {}) });
const wahr = (de, en, role = 'indicator') => ({ name: { de, en }, type: 'boolean', role });

/** Alle Datenpunkte eines Geräts außer den Orten und Knöpfen. zeitpunkt steht am Ende und wird zuletzt geschrieben. */
const DATENPUNKTE = {
    name: text('Name', 'Name', 'info.name'),
    status: { ...text('Status', 'Status', 'info.status'), states: STATUS_TEXTE },
    online: wahr('Sendet gerade', 'Currently sending', 'indicator.reachable'),
    akku: zahl('Akku', 'Battery', 'value.battery', '%'),
    laedt: wahr('Lädt', 'Charging'),
    breitengrad: zahl('Breitengrad', 'Latitude', 'value.gps.latitude', '°'),
    laengengrad: zahl('Längengrad', 'Longitude', 'value.gps.longitude', '°'),
    position: text('Position „Breite;Länge“', 'Position "latitude;longitude"', 'value.gps'),
    genauigkeit: zahl('Genauigkeit', 'Accuracy', 'value.gps.accuracy', 'm'),
    hoehe: zahl('Höhe', 'Altitude', 'value.gps.elevation', 'm'),
    tempo: zahl('Tempo', 'Speed', 'value.speed', 'km/h'),
    kurs: zahl('Kurs', 'Course', 'value.direction', '°'),
    'adresse.text': text('Adresse', 'Address', 'location'),
    'adresse.strasse': text('Straße', 'Street'),
    'adresse.hausnummer': text('Hausnummer', 'House number'),
    'adresse.ortsteil': text('Ortsteil', 'Suburb'),
    'adresse.ort': text('Ort', 'Town'),
    'fahrt.aktiv': wahr('Fahrt läuft', 'Trip running'),
    'fahrt.titel': text('Titel der Fahrt', 'Trip title'),
    'fahrt.beginn': zahl('Beginn der Fahrt', 'Start of trip', 'value.time'),
    'route.ziel': text('Ziel', 'Destination'),
    'route.ankunft': zahl('Voraussichtliche Ankunft', 'Estimated arrival', 'value.time'),
    'route.unsicher': wahr('Ankunft unsicher', 'Arrival uncertain'),
    'route.restzeit': zahl('Restzeit', 'Remaining time', 'value.interval', 'min'),
    'route.restweg': zahl('Restweg', 'Remaining distance', 'value.distance', 'km'),
    'route.angekommen': wahr('Am Ziel angekommen', 'Arrived at destination'),
    ort: text('Aktueller Ort', 'Current place'),
    anwesend: wahr('Anwesend', 'Present'),
    zeitpunkt: zahl('Zeitpunkt der Position', 'Time of position', 'value.time'),
};

const ORT_DATENPUNKTE = {
    anwesend: wahr('Gerät ist dort', 'Device is there'),
    seit: zahl('Letzte Ankunft oder Abfahrt', 'Last arrival or departure', 'value.time'),
};

const KNOEPFE = {
    starten: { art: 'start', name: { de: 'Tracking starten', en: 'Start tracking' } },
    stoppen: { art: 'stop', name: { de: 'Tracking stoppen', en: 'Stop tracking' } },
};

const oder = (wert, sonst = null) => (wert === undefined || wert === null ? sonst : wert);
const runde = (wert, stellen) => Math.round(wert * 10 ** stellen) / 10 ** stellen;

/**
 * Werte aller DATENPUNKTE für einen Stand. Unbekanntes ist null.
 *
 * @param {any} g Ereignis "device" des Servers
 * @param {string} ortAnwesend Name des Orts, der für "anwesend" zählt
 */
function werte(g, ortAnwesend) {
    const p = g.position || {};
    const a = g.address || {};
    const r = g.route || {};
    const orte = g.places || [];
    const gleich = name => name.trim().toLowerCase() === ortAnwesend.trim().toLowerCase();
    const zuhause = orte.find(o => gleich(o.name));
    return {
        name: g.name,
        status: STATUS[g.status] || null,
        online: g.status ? g.status !== 'offline' : null,
        akku: oder(g.battery),
        laedt: oder(g.charging),
        breitengrad: oder(p.lat),
        laengengrad: oder(p.lon),
        position: g.position ? `${p.lat};${p.lon}` : null,
        genauigkeit: oder(p.accuracy),
        hoehe: oder(p.altitude),
        tempo: oder(p.speed),
        kurs: oder(p.course),
        'adresse.text': oder(a.text, ''),
        'adresse.strasse': oder(a.street, ''),
        'adresse.hausnummer': oder(a.number, ''),
        'adresse.ortsteil': oder(a.suburb, ''),
        'adresse.ort': oder(a.place, ''),
        'fahrt.aktiv': !!g.trip,
        'fahrt.titel': oder(g.trip?.title, ''),
        'fahrt.beginn': oder(g.trip?.started),
        'route.ziel': oder(r.destination, ''),
        'route.ankunft': oder(r.eta),
        'route.unsicher': !!r.uncertain,
        'route.restzeit': typeof r.remain_s === 'number' ? Math.round(r.remain_s / 60) : null,
        'route.restweg': typeof r.remain_m === 'number' ? runde(r.remain_m / 1000, 1) : null,
        'route.angekommen': !!r.arrived,
        ort: orte
            .filter(o => o.inside)
            .map(o => o.name)
            .join(', '),
        anwesend: zuhause ? zuhause.inside : null,
        zeitpunkt: oder(p.time),
    };
}

/** Kennung für den Objektbaum aus einem Namen: "Omas Größe 2" wird "omas_groesse_2". */
function kennung(name, sonst) {
    const s = String(name)
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return s || sonst;
}

/**
 * Feste Zuordnung der Kennungen des Servers zu Namen im Objektbaum. Nach einem Umbenennen bleibt der alte Name im
 * Baum, damit Skripte und Aufzeichnungen weiterlaufen.
 */
class Zuordnung {
    constructor(sonst, belegt = []) {
        this.sonst = sonst;
        this.namen = new Map();
        this.belegt = new Set(belegt);
    }

    merke(id, name) {
        this.namen.set(id, name);
        this.belegt.add(name);
    }

    hole(id, name) {
        let k = this.namen.get(id);
        if (!k) {
            const basis = kennung(name, this.sonst);
            k = basis;
            for (let n = 2; this.belegt.has(k); n++) {
                k = `${basis}_${n}`;
            }
            this.merke(id, k);
        }
        return k;
    }
}

module.exports = { DATENPUNKTE, ORT_DATENPUNKTE, KANAELE, KNOEPFE, STATUS_TEXTE, werte, kennung, Zuordnung };
