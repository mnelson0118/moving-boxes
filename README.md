# Moving boxes
A phone-first moving inventory with QR labels. Hosted on GitHub Pages, synced with Firebase.

## One-time setup
1. GitHub: create a public repository named `moving-boxes` and upload these files. Settings > Pages > Deploy from branch `main`, folder `/`.
2. Firebase console: create a new project (free Spark plan).
   - Authentication > Sign-in method: turn on Email/Password.
   - Realtime Database: create it, then paste `database.rules.json` into the Rules tab and publish.
   - Project settings > Your apps > add a Web app. Copy its values into `firebase-config.js` (include `databaseURL`).
3. Open https://mnelson0118.github.io/moving-boxes/ and create your account. It shows your user ID.
4. In Realtime Database > Data, add `members/<your user ID>` = `true` (boolean). Reload.
5. Tap "Import backup" and choose the file exported from the old app.
6. On your phone: Share > Add to Home Screen (iPhone), or Install app (Android). Sign in once there.

Never commit the backup file: the repository is public.
