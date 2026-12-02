# Library Desk

A library management website with a **C++ backend**, a **SQLite database**, and two separate portals:

| Portal | Who | What they can do |
|---|---|---|
| **Borrower** | Library members | Browse every book, see which are available or not, request an available book, see their due dates, cancel requests, change password |
| **Librarian** | Staff | Approve or decline requests and set the **due date**, issue and return books, change due dates, see who borrowed which book with full borrower details, manage books and borrowers, see overdue reports |

**Demo logins** (loaded automatically on first run)

| Portal | ID | Password |
|---|---|---|
| Borrower | `M001` … `M006` (or their email) | the password you set in `SAMPLE_BORROWER_PASS` |
| Librarian | `librarian` (or your `LIBRARIAN_USER`) | the password you set in `LIBRARIAN_PASS` — never written in this repo |

---

## How it works

```
 Browser (HTML/CSS/JS)  ──fetch JSON──►  C++ server (cpp-httplib)  ──SQL──►  SQLite file
   index.html     login                    src/main.cpp   routes + rules        data/library.db
   librarian.html staff console            src/schema.hpp tables + sample data
   borrower.html  member portal            src/util.hpp   dates, passwords
```

- **C++ does all the real work.** Logins, permission checks, availability checks, the 3-book limit, due-date validation and every database write happen on the server. The JavaScript only displays what the server sends back.
- **Two roles, one login system.** Signing in creates a random session token stored in the `sessions` table and sent to the browser as an HttpOnly cookie. Every API route checks the role, so a borrower can't call librarian APIs even if they type the URL.
- **Passwords are never stored as plain text.** Each one gets a random salt and is hashed with SHA-256 20,000 times (`src/sha256.hpp`, `src/util.hpp`).
- **SQL injection is not possible.** Every query uses prepared statements with bound parameters (`src/database.hpp`).
- **Borrowers only see counts.** The borrower API returns "2 of 4 available", never who holds a copy.

### The request → approval → due date flow
1. A borrower clicks **Request** on an available book → a row is added to `requests` with status `pending`.
2. The librarian sees it under **Requests** (and on the dashboard), clicks **Approve**, and picks a **return-by date** (quick buttons: 1 week / 2 weeks / 3 weeks / 1 month).
3. The server checks again that a copy is still on the shelf, creates the loan with that due date, and marks the request `approved`.
4. The borrower sees the book under **My books** with a countdown ("6 days left", "Due today", "3 days overdue").
5. The librarian can **change the due date** at any time, and overdue books are flagged everywhere and listed on **Reports** with the borrower's phone number.

### Database tables
`librarians`, `borrowers`, `books`, `loans` (with `issued`, `due`, `returned`), `requests`, `activity`, `sessions`. See `src/schema.hpp`.

### Project files
```
library-desk/
├── src/
│   ├── main.cpp        web server, every API route, business rules
│   ├── schema.hpp      CREATE TABLE statements + sample data
│   ├── database.hpp    SQLite wrapper (prepared statements, JSON rows)
│   ├── util.hpp        dates, IDs, HTML escaping, password hashing
│   └── sha256.hpp      SHA-256 implementation
├── third_party/
│   ├── httplib.h       cpp-httplib (HTTP server, single header)
│   └── json.hpp        nlohmann/json (JSON, single header)
├── public/             the website the server sends to browsers
├── CMakeLists.txt      build instructions for the C++ code
└── Dockerfile          recipe for building and running it anywhere
```

---

## Run it on your own computer

### Option A — Docker (works on Windows, Mac and Linux)
1. Install **Docker Desktop** from docker.com and open it.
2. Open a terminal in the `library-desk` folder and run:
   ```bash
   docker build -t library-desk .
   docker run -p 8080:8080 library-desk
   ```
3. Open **http://localhost:8080**

### Option B — Build the C++ directly (Linux, Mac, or Windows with WSL)
```bash
# Ubuntu / WSL:
sudo apt install g++ cmake libsqlite3-dev
# Mac (with Homebrew):
brew install cmake sqlite

cmake -S . -B build
cmake --build build
./build/library_desk
```
Open **http://localhost:8080**. The database file is created at `data/library.db`.

> On Windows, use WSL (Windows Subsystem for Linux) or Docker; the code uses Linux/Mac system calls.

---

## Deploy it online (free) — step by step

You'll put the code on **GitHub**, then **Render** will build the Docker image and give you a public link like `https://library-desk-abcd.onrender.com`. No credit card is needed for the free plan.

### Step 1 — Put the code on GitHub
1. Make a free account at **github.com**.
2. Click **+** (top right) → **New repository**. Name it `library-desk`, leave it **Public**, and click **Create repository**.
3. On the next page click **uploading an existing file**.
4. Open the `library-desk` folder on your computer, select **everything inside it** (`src`, `public`, `third_party`, `CMakeLists.txt`, `Dockerfile`, `README.md`, `.dockerignore`, `.gitignore`) and drag it all into the browser.
   - `.dockerignore` and `.gitignore` are hidden files. On Mac press `Cmd + Shift + .` to see them; on Windows tick **View → Hidden items**. They're nice to have but not required.
5. Click **Commit changes**. Check that the repo shows `Dockerfile` at the top level (not inside another folder).

<details>
<summary>Prefer the command line? (if you have Git installed)</summary>

```bash
cd library-desk
git init
git add .
git commit -m "Library Desk"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/library-desk.git
git push -u origin main
```
</details>

### Step 2 — Create the web service on Render
1. Go to **render.com** → **Get Started** → sign up with your **GitHub** account.
2. In the dashboard click **+ New** → **Web Service**.
3. Choose **Git Provider → GitHub**, allow Render to see your repositories, then pick **library-desk**.
4. Fill in the form:
   - **Name:** `library-desk` (this becomes part of your URL)
   - **Language / Runtime:** **Docker** (it should pick this automatically because of the Dockerfile)
   - **Branch:** `main`
   - **Region:** whichever is closest to you (Singapore is closest to India)
   - **Instance Type:** **Free**
5. Under **Environment Variables**, click **Add Environment Variable**:
   - `LIBRARIAN_PASS` = a password of your choice. **Set this.** It's the only way to sign in as librarian; it is not stored anywhere in the code. (If you forget to set it, the server makes a random password and prints it in Render's **Logs** tab, but it changes on every restart.)
   - `SAMPLE_BORROWER_PASS` = the password for the sample borrowers `M001`–`M006`. (If not set, a random one is printed in the **Logs** tab.)
   - *(optional)* `LIBRARIAN_USER` = a different librarian username
   - *(optional)* `TZ` = your time zone, e.g. `Asia/Kolkata` (already the default)
6. Open **Advanced** and set **Health Check Path** to `/healthz`.
7. Click **Create Web Service** (or **Deploy Web Service**).

### Step 3 — Wait for the build
Render shows a live log. It installs the compiler, compiles your C++ code and starts the server. **The first build takes about 5–10 minutes.** When you see

```
Library Desk running on http://localhost:10000
```

and the status turns green (**Live**), click the URL at the top of the page. That's your website. 🎉

### Step 4 — Updating the site later
Change a file → upload it to GitHub again (or `git push`). Render notices and rebuilds automatically.

### Things to know about the free plan
- **It sleeps after 15 minutes with no visitors.** The next visit takes about a minute to wake it up. **Open the site 2–3 minutes before your presentation** so it's awake.
- **The database resets when it sleeps, restarts or redeploys.** Free services have no permanent disk, so the SQLite file is wiped. The server automatically reloads the sample data each time, so the demo always works, but anything you add during the demo will be gone later.
- **Want data to stay permanently?** Upgrade the service to a paid instance, add a **Disk** in Render with mount path `/var/data`, and add the environment variable `DB_PATH=/var/data/library.db`. Nothing in the code needs to change.

### If something goes wrong
| Problem | Fix |
|---|---|
| Render says "no Dockerfile found" | The files are inside a sub-folder on GitHub. `Dockerfile` must be at the top of the repo. Re-upload the *contents* of the folder. |
| Build fails with `fatal error: ... No such file` | A folder didn't upload. Check `src/`, `public/` and `third_party/` all appear on GitHub with their files. |
| Site shows "Service Unavailable" for a minute | It's waking up from sleep — wait and refresh. |
| Can't sign in as librarian | Use the password in your `LIBRARIAN_PASS` setting (Render → your service → **Environment**). Not set? Check the **Logs** tab for the temporary password. |
| Everything I added disappeared | Expected on the free plan (see above). Use **Reset to sample data** to start a clean demo. |

---

## Presentation demo (about 3 minutes)
1. **Login page** — point out the two portals.
2. **Borrower (`M001`)** → *Browse books*: filter by **Available / Not available**, search, then **Request** an available book. Show *My books*: the pending request and the due-date countdown on a borrowed book.
3. **Sign out → Librarian** → the dashboard shows the new request, overdue count, and books due soonest.
4. **Requests → Approve**: pick **2 weeks** as the due date. Show the toast and the loan appearing under *Issue & return*.
5. Click a borrower's name → the **details drawer**: phone, email, books they hold with due dates, history. Use **Due date** to extend a loan.
6. **Reports** → overdue list with phone numbers, most-borrowed titles, stock by category.
7. Sign back in as the borrower to show the request is now **Approved** with its due date.

## API reference
| Method | Path | Who |
|---|---|---|
| POST | `/api/login` · `/api/logout` | anyone |
| GET | `/api/me` | anyone |
| GET | `/api/staff/state` | librarian |
| POST / PUT / DELETE | `/api/books`, `/api/books/:id` | librarian |
| POST / PUT / DELETE | `/api/borrowers`, `/api/borrowers/:id` | librarian |
| POST | `/api/loans` · `/api/loans/:id/return` | librarian |
| PUT | `/api/loans/:id/due` | librarian |
| POST | `/api/requests/:id/approve` · `/api/requests/:id/reject` | librarian |
| POST | `/api/reset` | librarian |
| GET | `/api/my/state` | borrower |
| POST | `/api/my/requests` · `/api/my/requests/:id/cancel` · `/api/my/password` | borrower |

Libraries used: [cpp-httplib](https://github.com/yhirose/cpp-httplib) (MIT), [nlohmann/json](https://github.com/nlohmann/json) (MIT), [SQLite](https://sqlite.org) (public domain).
