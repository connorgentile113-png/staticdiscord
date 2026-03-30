# Static Discord

A fully static Discord-style client powered by Firebase:

- Firestore stores servers, channels, members, and messages.
- Firestore also stores friend relationships, DM threads, server invites, and public/private server metadata.
- Realtime Database stores presence and typing indicators.
- `index.html` can open directly from `file://` in this folder.
- `index.html` can also boot from jsDelivr after you publish this folder to GitHub.

## Files

- `index.html`: standalone loader
- `app.js`: UI and app state
- `firebase-client.js`: Firebase auth, Firestore, and Realtime Database
- `styles.css`: Discord-inspired styling
- `firestore.txt`: Firestore security rules
- `realtime.txt`: Realtime Database rules

## jsDelivr booting

`index.html` tries two sources in order:

1. `window.STATIC_DISCORD_CDN_BASE` or `?cdn=https://cdn.jsdelivr.net/gh/...`
2. Local files in the same folder

To make a downloaded `index.html` work by itself after you push this repo to GitHub, either:

- edit the placeholder in `index.html` to your real jsDelivr URL, or
- open it with a `cdn` query parameter pointing to your published repo

Example:

```text
https://cdn.jsdelivr.net/gh/YOUR_GITHUB_USERNAME/Static-Discord@main
```

## Firebase setup

1. Enable Email/Password in Firebase Authentication -> Sign-in method.
2. Create a Firestore database in production or test mode.
3. Create a Realtime Database.
4. Paste `firestore.txt` into Firestore Rules.
5. Paste `realtime.txt` into Realtime Database Rules.

## Notes

- This app now uses a username + password login screen. Internally, the username is mapped to a hidden email-style identifier for Firebase Auth.
- A starter server is created automatically for each new account.
- Public servers appear in a built-in Discover store.
- Invite links use the form `?share=inviteCode`.
- DMs are backed by friend relationships and direct-message threads.
- Private friend group servers can be created from the DMs view.
- Roles are stored on server memberships as `owner`, `moderator`, or `member`.
- Everything is static client-side HTML, CSS, and JavaScript.
- The local folder version now works without a local web server because the app loader uses classic scripts instead of local ES module imports.
- If you want fully public hosting, GitHub + jsDelivr works well for the asset files.
