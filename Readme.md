# Cramsly

Flashcard decks with spaced repetition, auto-made quizzes and share links. No AI, no backend, no build step.

## Run it

Open `index.html` in a browser. That's it.

## Put it online (free)

Drag the whole `cramsly` folder onto Netlify Drop (app.netlify.com/drop), or push it to GitHub and turn on GitHub Pages. Share links only work for other people once the app is hosted.

## Files

```
index.html        page shell
css/styles.css    all styling (light and dark)
js/store.js       decks and cards, saved in localStorage
js/srs.js         spaced repetition schedule + quiz builder
js/share.js       share links and backup/restore
js/views.js       every screen (home, deck, study, quiz, import)
js/app.js         routing, buttons, forms, keyboard shortcuts
```

Scripts load in the order shown in `index.html`.

## What v1 does

- Make decks, add cards one at a time (Tab, Enter) or paste many at once
- Study with Again / Good / Easy and a simple spaced repetition schedule
- Quiz built from the deck's own cards (needs 4+ cards)
- Share a deck as a link; opening it offers to add a copy
- Save and restore a backup file

Keyboard: Space flips a card, 1 / 2 / 3 rate it. In quizzes, 1 to 4 pick an answer and Enter moves on.

## Next steps

1. Accounts + cloud sync: replace `load()` / `save()` in `js/store.js` with Supabase or Firebase calls.
2. Make it installable (PWA): add a manifest and a service worker so it works offline.
3. Public deck search, once there are accounts.