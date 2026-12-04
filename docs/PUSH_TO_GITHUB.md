# Put Billerboard on GitHub (for a non-technical user)

The folder is already a git repository with one commit. You only need to create the
empty repository on GitHub and push. Pick **one** of the two methods below.

---

## Method A — GitHub Desktop (easiest, no commands)

1. Install **GitHub Desktop**: <https://desktop.github.com>
2. Open it and sign in with your GitHub account.
3. Menu **File → Add local repository…**
4. Choose this folder:
   `/Users/mohitsoni/Downloads/resume tailor/billerboard`
5. Click **Publish repository**.
6. Name it **Billerboard**, choose **Private**, click **Publish**.

Done. Your code is on GitHub and `node_modules` / your database are not uploaded.

---

## Method B — Terminal (copy-paste)

1. Create an **empty** repository named **Billerboard** on <https://github.com/new>.
   Do **not** tick "Add a README", ".gitignore" or "license".
2. Open Terminal and run these lines one at a time, replacing `YOURNAME`:

```bash
cd "/Users/mohitsoni/Downloads/resume tailor/billerboard"
git remote add origin https://github.com/YOURNAME/Billerboard.git
git branch -M main
git push -u origin main
```

3. When asked, sign in through the browser window that opens.

If `git remote add` says the remote already exists, run:

```bash
git remote set-url origin https://github.com/YOURNAME/Billerboard.git
```

---

## After it is on GitHub

Tell me the repository URL. I will then:

- add a GitHub Actions workflow that runs `npm test` on every push,
- prepare the Render deployment settings,
- prepare the exact environment-variable list (you paste the secret values).

---

## What gets uploaded

Only source code, docs and tests:

```
server/  public/  tests/  docs/  package.json  package-lock.json
README.md  start.command  .gitignore  .env.example
```

Never uploaded: `node_modules/`, `data/*.db`, `.env`, logs. Customer data stays local.
