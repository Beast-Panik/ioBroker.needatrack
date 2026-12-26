'use strict';
// Verbindung zum Tracking-Server: Server-Sent Events mit JSON über HTTPS, der Adapter baut sie nach außen auf.

// Der Server schickt alle 25 s ein Lebenszeichen.
const STILLE_MS = 70000;
const WARTE_MIN_MS = 5000;
const WARTE_MAX_MS = 300000;
// Mit ungültigem Schlüssel hilft nur ein neuer. Der Server sperrt Adressen mit vielen Fehlversuchen, deshalb selten.
const WARTE_SCHLUESSEL_MS = 1800000;
// Ein Ereignis ist ein Gerät mit seinen Orten, mehr als das ist kein Server dieser Art.
const MAX_EREIGNIS = 1 << 20;

/** Zerlegt einen Datenstrom in Ereignisse { name, daten }. Zeilen dürfen über Stücke verteilt sein. */
class Zerleger {
    constructor() {
        this.decoder = new TextDecoder();
        this.rest = '';
        this.name = '';
        this.daten = [];
        this.laenge = 0;
    }

    lies(stueck) {
        const fertig = [];
        this.rest += this.decoder.decode(stueck, { stream: true });
        const zeilen = this.rest.split('\n');
        this.rest = zeilen.pop();
        for (const roh of zeilen) {
            const zeile = roh.endsWith('\r') ? roh.slice(0, -1) : roh;
            if (zeile === '') {
                if (this.daten.length) {
                    fertig.push({ name: this.name || 'message', daten: JSON.parse(this.daten.join('\n')) });
                }
                this.name = '';
                this.daten = [];
                this.laenge = 0;
                continue;
            }
            const m = /^(event|data): ?(.*)$/.exec(zeile);
            if (m && m[1] === 'event') {
                this.name = m[2];
            } else if (m) {
                this.daten.push(m[2]);
                this.laenge += m[2].length;
            }
        }
        if (this.rest.length + this.laenge > MAX_EREIGNIS) {
            throw new Error('Antwort des Servers ist zu groß');
        }
        return fertig;
    }
}

/**
 * Prüft die Adresse des Servers. Der Schlüssel darf nicht unverschlüsselt durchs Internet, http ist deshalb nur für
 * den eigenen Rechner und das eigene Netz erlaubt.
 */
function pruefeAdresse(text) {
    let url;
    try {
        url = new URL(String(text || '').trim());
    } catch {
        throw new Error('Die Adresse des Servers ist ungültig, z. B. https://tracking.example.org');
    }
    const lokal =
        !url.hostname.includes('.') ||
        /^(127|10)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname) ||
        url.hostname === '[::1]';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && lokal)) {
        throw new Error('Die Adresse des Servers muss mit https:// beginnen');
    }
    if (url.username || url.password) {
        throw new Error('Die Adresse des Servers darf keine Zugangsdaten enthalten');
    }
    return url.origin;
}

/** Wartezeit bis zum nächsten Versuch: verdoppelt sich, mit Streuung, damit nicht alle gleichzeitig kommen. */
function warteMs(versuch, zufall = Math.random()) {
    const ms = Math.min(WARTE_MIN_MS * 2 ** Math.min(versuch, 10), WARTE_MAX_MS);
    return Math.round(ms * (0.75 + zufall / 2));
}

/** Hält die Verbindung und meldet Ereignisse, bis stopp() kommt. */
class Strom {
    /**
     * @param {object} o
     * @param {string} o.adresse Adresse des Servers aus pruefeAdresse
     * @param {string} o.schluessel Schlüssel der Anbindung
     * @param {(name: string, daten: any) => Promise<void>} o.ereignis wird nacheinander aufgerufen
     * @param {(verbunden: boolean) => void} o.zustand
     * @param {{debug: Function, info: Function, warn: Function, error: Function}} o.log
     * @param {(fn: Function, ms: number) => any} [o.setTimeout]
     * @param {(t: any) => void} [o.clearTimeout]
     */
    constructor(o) {
        this.o = { setTimeout, clearTimeout, ...o };
        this.versuch = 0;
        this.zuletzt = '';
        this.beendet = false;
    }

    start() {
        this.verbinde().catch(err => this.o.log.error(`Verbindung unerwartet beendet: ${err.message}`));
    }

    stopp() {
        this.beendet = true;
        this.o.clearTimeout(this.timer);
        this.o.clearTimeout(this.wache);
        this.abbruch?.abort();
    }

    lebt() {
        this.o.clearTimeout(this.wache);
        this.wache = this.o.setTimeout(() => this.abbruch?.abort(), STILLE_MS);
    }

    async verbinde() {
        let warte = null;
        this.abbruch = new AbortController();
        this.lebt();
        try {
            warte = await this.lies();
        } catch (err) {
            const grund = this.abbruch.signal.aborted ? 'keine Antwort' : err.cause?.message || err.message;
            this.melde('warn', `Keine Verbindung zum Server: ${grund}`);
        }
        this.o.clearTimeout(this.wache);
        // Auch nach einem Fehler beim Verarbeiten darf die alte Verbindung nicht offen bleiben.
        this.abbruch.abort();
        if (this.beendet) {
            return;
        }
        this.o.zustand(false);
        warte ??= warteMs(this.versuch++);
        this.o.log.debug(`Nächster Versuch in ${Math.round(warte / 1000)} s`);
        this.timer = this.o.setTimeout(() => this.start(), warte);
    }

    /** Dieselbe Meldung steht bei jedem weiteren Versuch nur noch im Debug-Protokoll. */
    melde(stufe, text) {
        if (this.beendet) {
            return;
        }
        this.o.log[text === this.zuletzt ? 'debug' : stufe](text);
        this.zuletzt = text;
    }

    /** Liest bis zum Ende der Verbindung und liefert die Wartezeit, null heißt die übliche. */
    async lies() {
        const antwort = await fetch(`${this.o.adresse}/v1/integration/events`, {
            headers: {
                Authorization: `Bearer ${this.o.schluessel}`,
                Accept: 'text/event-stream',
                // Ein Proxy, der komprimiert, hält Ereignisse sonst zurück, bis genug zusammenkommt.
                'Accept-Encoding': 'identity',
            },
            redirect: 'error',
            signal: this.abbruch.signal,
        });
        if (antwort.status === 401) {
            this.melde('error', 'Der Server kennt diesen Schlüssel nicht. Bitte im Web unter „Anbindungen“ einen neuen erzeugen und hier eintragen.');
            return WARTE_SCHLUESSEL_MS;
        }
        if (antwort.status === 403) {
            this.melde('error', 'Das Konto ist auf dem Server gesperrt.');
            return WARTE_SCHLUESSEL_MS;
        }
        if (antwort.status !== 200 || !antwort.headers.get('content-type')?.startsWith('text/event-stream')) {
            this.melde('warn', `Unerwartete Antwort des Servers: Status ${antwort.status}`);
            const sekunden = Number(antwort.headers.get('retry-after'));
            return sekunden > 0 ? Math.max(Math.min(sekunden * 1000, WARTE_SCHLUESSEL_MS), WARTE_MIN_MS) : null;
        }
        const zerleger = new Zerleger();
        for await (const stueck of antwort.body) {
            this.lebt();
            for (const { name, daten } of zerleger.lies(stueck)) {
                if (this.beendet) {
                    return null;
                }
                if (name === 'bye') {
                    return this.abschied(daten);
                }
                await this.o.ereignis(name, daten);
                if (name === 'hello') {
                    this.versuch = 0;
                    this.zuletzt = '';
                    this.o.zustand(true);
                }
            }
        }
        this.melde('info', 'Der Server hat die Verbindung beendet.');
        return null;
    }

    abschied({ reason, retry_ms: ms }) {
        if (reason === 'unauthorized') {
            // Der nächste Versuch bekommt die genaue Antwort.
            return WARTE_MIN_MS;
        }
        this.o.log.debug(`Server beendet die Verbindung: ${reason}`);
        return Math.min(Math.max(Number(ms) || 0, 1000), WARTE_MAX_MS);
    }

    /** Schickt einen Befehl an ein Gerät. Der Server stellt ihn zu, sobald sich das Gerät meldet. */
    async befehl(geraet, art) {
        const antwort = await fetch(
            `${this.o.adresse}/v1/integration/devices/${encodeURIComponent(geraet)}/commands`,
            {
                method: 'POST',
                headers: { Authorization: `Bearer ${this.o.schluessel}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: art }),
                redirect: 'error',
                signal: AbortSignal.timeout(15000),
            },
        );
        if (antwort.status === 201) {
            return;
        }
        const fehler = await antwort.json().catch(() => ({}));
        const texte = {
            forbidden: 'Diese Anbindung darf nicht starten und stoppen',
            command_limit: 'Für das Gerät warten schon zu viele Befehle',
            device_revoked: 'Das Gerät ist gesperrt',
            not_found: 'Das Gerät gehört nicht zu dieser Anbindung',
        };
        throw new Error(texte[fehler.error] || `Status ${antwort.status}`);
    }
}

module.exports = { Strom, Zerleger, pruefeAdresse, warteMs };
