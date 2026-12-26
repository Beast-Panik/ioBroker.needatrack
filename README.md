# ioBroker.needatrack

Bringt Position, Status und Ankunft der eigenen Geräte vom eigenen Tracking-Server in ioBroker, auf Wunsch lässt sich
das Tracking von dort starten und stoppen.

**Stand:** frühe Testfassung. Der Adapter braucht den Tracking-Server ab Version 0.7.0-alpha.2, mit anderen Diensten
arbeitet er nicht.

- Neue Positionen kommen sofort, ohne regelmäßiges Abfragen.
- Der Adapter baut die Verbindung nach außen auf. Am Router muss dafür nichts geöffnet werden.
- In ioBroker liegt kein Passwort, nur ein eigener Schlüssel. Er sieht nur die ausgewählten Geräte und lässt sich auf
  dem Server jederzeit sperren.
- Der Adapter spricht nur mit diesem Server. Auch die Adressen kommen von dort, kein Kartendienst erfährt Standorte.

## Installation

Der Adapter steht nicht im offiziellen ioBroker-Repository. Im Admin unter „Adapter“ über „Aus eigener URL
installieren“ (GitHub-Symbol) mit der Adresse `https://github.com/Beast-Panik/ioBroker.needatrack`, oder auf der
Konsole:

```
iobroker url https://github.com/Beast-Panik/ioBroker.needatrack
iobroker add needatrack
```

## Einrichten

1. Im Web des Tracking-Servers unter „Teilen“, „Orte“ die Orte anlegen, z. B. „Zuhause“ und „Arbeit“.
2. Unter „Teilen“, „Anbindungen“ eine Anbindung anlegen, Geräte auswählen und bei Bedarf „Starten und stoppen
   erlauben“ einschalten. Der Server zeigt den Schlüssel dabei einmal an.
3. In der Instanz Adresse und Schlüssel eintragen. ioBroker speichert den Schlüssel verschlüsselt.

Die Adresse muss mit `https://` beginnen, unverschlüsselt geht es nur im eigenen Netz.

## Datenpunkte

Je Gerät, z. B. `needatrack.0.handy`. Der Name im Baum entsteht beim ersten Kontakt und bleibt, auch wenn das Gerät auf
dem Server später anders heißt. Unbekannte Werte sind `null`.

| Datenpunkt | Bedeutung |
|---|---|
| `anwesend` | Gerät ist am Ort aus der Einstellung „Ort für anwesend“ (Vorgabe „Zuhause“), `null` ohne diesen Ort |
| `ort` | Name des Orts, an dem das Gerät ist, sonst leer |
| `orte.<ort>.anwesend`, `.seit` | je Ort: ist das Gerät dort, Zeit der letzten Ankunft oder Abfahrt |
| `status` | `faehrt`, `steht`, `offline`, `abseits` (der Route) oder `angekommen` |
| `online` | das Gerät sendet gerade |
| `breitengrad`, `laengengrad`, `position` | Position, zusammen als `Breite;Länge` |
| `genauigkeit`, `hoehe`, `tempo`, `kurs` | in m, m, km/h und Grad |
| `zeitpunkt` | Zeitpunkt der Position in ms |
| `akku`, `laedt` | Akkustand in % und ob das Gerät lädt |
| `adresse.text`, `.strasse`, `.hausnummer`, `.ortsteil`, `.ort` | Adresse zur Position, leer ohne Kartendatei auf dem Server |
| `fahrt.aktiv`, `.titel`, `.beginn` | laufende Fahrt |
| `route.ziel`, `.ankunft`, `.unsicher`, `.restzeit`, `.restweg`, `.angekommen` | Ziel und voraussichtliche Ankunft bei einer Fahrt mit Route, Restzeit in min, Restweg in km |
| `starten`, `stoppen` | Knöpfe, nur wenn die Anbindung das darf. Das Gerät führt den Befehl aus, sobald es ihn beim Server abholt |

`zeitpunkt` wird als letzter Wert geschrieben. Wer mehrere Werte einer Position zusammen auswertet, reagiert am besten
darauf:

```js
on({ id: 'needatrack.0.handy.zeitpunkt', change: 'ne' }, () => {
    log(`${getState('needatrack.0.handy.adresse.text').val}, ${getState('needatrack.0.handy.tempo').val} km/h`);
});

// Ankunft und Abfahrt
on({ id: 'needatrack.0.handy.anwesend', change: 'ne' }, obj => {
    if (obj.state.val === true) { /* Licht an */ }
    if (obj.state.val === false) { /* Heizung absenken */ }
});
```

Eine Ankunft oder Abfahrt zählt erst nach zwei Positionen in Folge, ein einzelner Ausreißer löst nichts aus. Reißt die
Verbindung zum Server ab, wird `info.connection` falsch, die letzten Werte bleiben stehen. Wird ein Gerät auf dem Server
abgewählt, werden seine Werte `null`, die Objekte bleiben für Aufzeichnungen und Skripte erhalten.

## Entwicklung

`npm test` prüft Verbindung und Datenpunkte ohne ioBroker.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Adressen stammen aus der Kartendatei des Servers:
© [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright).
