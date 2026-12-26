# Buzzboard

[![Tests](https://github.com/CrimNinja/buzzboard/actions/workflows/test.yml/badge.svg)](https://github.com/CrimNinja/buzzboard/actions/workflows/test.yml)

Host a Jeopardy-style quiz from your Windows or Mac laptop. Players scan a QR code and buzz in from
their phone's browser: no app, no account.

![The big screen, showing the clue board and scores](docs/board.png)

| You run the game | Players buzz in |
| --- | --- |
| ![The host page, with the answer and Right and Wrong buttons](docs/host.png) | <img src="docs/phone.png" alt="A phone showing the clue and a large green Buzz button" width="240"> |

- **Nothing to install for players.** They scan, type a name and play.
- **Bring your own questions** as CSV or JSON, or write them in the built-in editor.
- **The full game:** Daily Doubles, several rounds, and a final with wagers and answers typed on phones.
- **Forgiving:** undo, editable scores, and games that survive a restart or a dropped phone.
- **Runs on your laptop.** No cloud service, no dependencies, and it works without internet.

## Start

1. Download this repository (**Code > Download ZIP**, then unzip it) or clone it.
1. Install [Node.js](https://nodejs.org) 22 or newer. Only the host needs it, once. There is nothing else to install.
1. Windows: double-click `start.bat`. Mac: double-click `start.command`.
   If macOS blocks it the first time, see [Mac says it can't be opened](#mac-says-it-cant-be-opened).
1. Your browser opens the host page. If the firewall asks about Node.js, allow it, or phones can't connect.

Then click **Open big screen**, put that window on the projector or share it in your call, and press **Start game**.

| Page | Who | Shows answers? |
| --- | --- | --- |
| Host page | only you | yes |
| Big screen (`/screen`) | projector or screen share | once revealed |
| Join page (`/`) | players' phones | once revealed |

With a single mirrored display, open "Run the game from your own phone" on the host page before you start
sharing, and control the game from there.

### Mac says it can't be opened

macOS blocks scripts downloaded with a browser until you allow them. You only need to do this once:

1. Double-click `start.command`, then click **Done** (not Move to Trash).
1. Open **System Settings > Privacy & Security**, scroll down to the message about `start.command` and click **Open Anyway**.
   On macOS 14 or older you can instead right-click the file and choose **Open**.

Or skip the warning by starting it from Terminal: type `bash ` (with a space), drag `start.command` into the
window and press Enter. Copies made with `git clone` are not blocked.

## How a game runs

1. Click the clue a player picks and read it out.
2. Press `Space` to open the buzzers. Tapping early costs a player a quarter of a second.
3. The first to buzz answers out loud. Press `Y` for right or `N` for wrong; a wrong answer reopens the buzzers for the others.
4. `R` shows the answer when nobody knows, and `Space` returns to the board. `Ctrl+Z` (`Cmd+Z` on a Mac) undoes nearly anything.

Daily Double wagers, final wagers and final answers are entered on the phones. Players need a positive score
to take part in the final. You can correct any score by typing over it.

The game is saved continuously. If the laptop restarts or a phone drops out, reopen it and carry on.
A player who switches phone gets their score back by joining with the same name.

## Boards

Use **Boards > New board** to write one in the browser, or drop a CSV or JSON file on the host page.
Exporting a board as CSV gives you a template for Excel or Google Sheets. See `samples/` for both formats.

**CSV**: the first row names the columns. Only `category`, `clue` and `answer` are required.

```csv
round,category,value,clue,answer,daily_double
1,World Capitals,200,This Finnish capital sits on the Gulf of Finland,Helsinki,
1,World Capitals,400,"Not Sydney, but this planned city",Canberra,yes
Final,Inventions,,Tim Berners-Lee proposed this in 1989,The World Wide Web,
```

**JSON**

```json
{
  "title": "My quiz",
  "rounds": [
    {
      "name": "Round 1",
      "categories": [
        { "name": "World Capitals", "clues": [{ "value": 200, "clue": "…", "answer": "…", "dailyDouble": false }] }
      ]
    }
  ],
  "final": { "category": "…", "clue": "…", "answer": "…" }
}
```

A `question` column or key is read as the clue. Blank clues are allowed and can't be picked.

## Remote players, or Wi-Fi that blocks phones

Phones must reach your laptop. Guest and corporate Wi-Fi often prevents that. Two ways round it:

- Use a phone hotspot for the laptop and the players.
- Use a tunnel, which also works for remote colleagues. With
  [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) installed, run
  `cloudflared tunnel --url http://localhost:4242` and paste the address it prints under
  "Phones can't connect?" on the host page. Anyone with that address can join while it runs, so check
  your company's rules first and stop it afterwards.

The host page is protected by a secret key in its link. Don't share that link: it shows the answers.

## For developers

No dependencies and no build step. `npm start` runs it (`-- --port 5000 --no-open` are optional) and `npm test` tests it.

- `src/game.js`: the rules, a plain state machine that also decides what each role may see
- `src/app.js`: HTTP and WebSocket server around the game; `src/ws.js` is the WebSocket protocol
- `public/`: the three pages, plus `board.js` (file formats, shared with the server)
- `data/`: your boards, the running game and the host key; not in git

## License

[MIT](LICENSE). Buzzboard is a hobby project, not affiliated with or endorsed by the makers of Jeopardy!
