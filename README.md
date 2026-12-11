# RoomTurn

RoomTurn is a shared chore board for roommates. Assign a first turn, mark a chore done, and see who is up next. Recurring chores rotate in household join order. One-time chores move into the completion history.

## Connect Supabase

1. Create a new Supabase project.
2. In its SQL Editor, run [supabase/schema.sql](supabase/schema.sql) once.
3. In Authentication settings, enable **Anonymous Sign-Ins**.
4. In **Connect**, copy the Project URL and the **publishable** key into [public/config.js](public/config.js). Use the browser-safe publishable key. Keep the database password and Supabase secret keys outside the repository.

The example household uses browser storage. Shared households use Supabase Auth and Database. A roommate joins via an invite link and keeps their profile in that browser. From another device, they can use the invite link to join with a new profile.

## Host

GitHub Pages serves the root of the `gh-pages` branch. To publish changes to `public`, commit them on `main`, then run the following from PowerShell:

```powershell
git fetch origin gh-pages
$siteCommit = git commit-tree 'HEAD:public' -p 'origin/gh-pages' -m 'Update RoomTurn site'
git push origin "${siteCommit}:refs/heads/gh-pages"
```

Any static host can serve the `public` directory. For a local test, serve `public` over HTTP instead of opening the HTML file directly.

## Verify sharing

1. Open the app and create a household.
2. Open the copied invite in a private browser window and join with a different name.
3. In the first window, add a recurring chore and mark it done.
4. Check that both windows show the new assignee and the same completion in **Done**. Open boards refresh every five seconds.
