// Database tables and the sample data used for demos.
#pragma once
#include <cstdlib>
#include <iostream>
#include <tuple>

#include "database.hpp"
#include "util.hpp"

constexpr int LOAN_DAYS = 14;  // default loan period
constexpr int MAX_BOOKS = 3;   // books a borrower may hold + request at once

inline void createSchema(Database& db) {
  db.exec(R"SQL(
    CREATE TABLE IF NOT EXISTS librarians (
      username   TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      password   TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS borrowers (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      phone      TEXT NOT NULL,
      email      TEXT NOT NULL DEFAULT '',
      joined     TEXT NOT NULL,
      password   TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS books (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      author     TEXT NOT NULL DEFAULT '',
      category   TEXT NOT NULL DEFAULT '',
      total      INTEGER NOT NULL CHECK (total >= 1),
      added      TEXT NOT NULL
    );
    -- book_title / borrower_name are copied in so history survives deletions
    CREATE TABLE IF NOT EXISTS loans (
      id            TEXT PRIMARY KEY,
      book_id       TEXT NOT NULL,
      borrower_id   TEXT NOT NULL,
      book_title    TEXT NOT NULL,
      borrower_name TEXT NOT NULL,
      issued        TEXT NOT NULL,
      due           TEXT NOT NULL,
      returned      TEXT
    );
    CREATE TABLE IF NOT EXISTS requests (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id       TEXT NOT NULL,
      borrower_id   TEXT NOT NULL,
      book_title    TEXT NOT NULL,
      borrower_name TEXT NOT NULL,
      requested     TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | cancelled
      note          TEXT NOT NULL DEFAULT '',
      decided       TEXT,
      loan_id       TEXT
    );
    CREATE TABLE IF NOT EXISTS activity (
      id    INTEGER PRIMARY KEY AUTOINCREMENT,
      t     INTEGER NOT NULL,
      type  TEXT NOT NULL,
      text  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token    TEXT PRIMARY KEY,
      role     TEXT NOT NULL,      -- librarian | borrower
      user_id  TEXT NOT NULL,
      expires  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_loans_book ON loans(book_id, returned);
    CREATE INDEX IF NOT EXISTS idx_loans_borrower ON loans(borrower_id, returned);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
  )SQL");
}

inline void logActivity(Database& db, const std::string& type, const std::string& html) {
  db.run("INSERT INTO activity (t, type, text) VALUES (?, ?, ?)", {nowMs(), type, html});
  db.run("DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT 100)");
}

// Make sure a librarian account exists. LIBRARIAN_USER / LIBRARIAN_PASS env vars set the login;
// without LIBRARIAN_PASS a random password is generated and printed to the server log.
inline void ensureLibrarian(Database& db) {
  const char* envUser = std::getenv("LIBRARIAN_USER");
  const char* envPass = std::getenv("LIBRARIAN_PASS");
  std::string user = envUser && *envUser ? envUser : "librarian";
  if (envPass && *envPass) {
    db.run("INSERT INTO librarians (username, name, password) VALUES (?, 'Head Librarian', ?) "
           "ON CONFLICT(username) DO UPDATE SET password = excluded.password",
           {user, hashPassword(envPass)});
  } else if (db.scalar("SELECT COUNT(*) FROM librarians") == 0) {
    // No LIBRARIAN_PASS set: make a random one-off password instead of a guessable default.
    // It is printed only to the server log, which only the site owner can see.
    std::string pass = randomHex(6);
    db.run("INSERT INTO librarians (username, name, password) VALUES (?, 'Head Librarian', ?)",
           {user, hashPassword(pass)});
    std::cout << "\n*** LIBRARIAN_PASS is not set. Temporary librarian login: " << user << " / " << pass << "\n"
              << "*** Set LIBRARIAN_PASS to choose your own password (it changes on every fresh start otherwise).\n" << std::endl;
  }
}

// Wipe catalogue + lending data and load the sample set (librarian accounts are kept).
inline void seedSampleData(Database& db) {
  std::lock_guard<std::recursive_mutex> lock(db.mtx);
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM books; DELETE FROM borrowers; DELETE FROM loans; DELETE FROM requests;"
            "DELETE FROM activity; DELETE FROM sessions WHERE role = 'borrower';");
    const std::string today = todayISO();
    auto ago = [&](int n) { return addDays(today, -n); };

    const std::tuple<const char*, const char*, const char*, const char*, int> books[] = {
      {"B101", "Clean Code", "Robert C. Martin", "Programming", 4},
      {"B102", "The Pragmatic Programmer", "Hunt & Thomas", "Programming", 3},
      {"B103", "Introduction to Algorithms", "Cormen et al.", "Computer Science", 2},
      {"B104", "Database System Concepts", "Silberschatz et al.", "Computer Science", 3},
      {"B105", "Wings of Fire", "A. P. J. Abdul Kalam", "Biography", 5},
      {"B106", "The Alchemist", "Paulo Coelho", "Fiction", 4},
      {"B107", "Sapiens", "Yuval Noah Harari", "History", 2},
      {"B108", "Atomic Habits", "James Clear", "Self-help", 3},
      {"B109", "Discrete Mathematics", "Kenneth Rosen", "Mathematics", 2},
      {"B110", "Ponniyin Selvan Vol. 1", "Kalki", "Fiction", 1}};
    for (auto& [id, title, author, cat, total] : books)
      db.run("INSERT INTO books VALUES (?, ?, ?, ?, ?, ?)",
             {std::string(id), std::string(title), std::string(author), std::string(cat), (long long)total, ago(60)});

    // Every sample borrower signs in with their ID and the password in SAMPLE_BORROWER_PASS.
    // Not set? A random one is made and printed to the server log (only the site owner sees it).
    const char* envBp = std::getenv("SAMPLE_BORROWER_PASS");
    std::string plain = envBp && *envBp ? envBp : randomHex(6);
    if (!(envBp && *envBp))
      std::cout << "*** SAMPLE_BORROWER_PASS is not set. Sample borrowers M001-M006 sign in with: " << plain << std::endl;
    const std::string pw = hashPassword(plain);
    const std::tuple<const char*, const char*, const char*, const char*> people[] = {
      {"M001", "Priya Raman", "98400 11223", "priya.r@example.com"},
      {"M002", "Arjun Kumar", "98400 44556", "arjun.k@example.com"},
      {"M003", "Divya Shankar", "98400 77889", "divya.s@example.com"},
      {"M004", "Karthik Selvam", "98410 22334", "karthik.s@example.com"},
      {"M005", "Meena Joseph", "98410 55667", "meena.j@example.com"},
      {"M006", "Rahul Nair", "98410 88990", "rahul.n@example.com"}};
    for (auto& [id, name, phone, email] : people)
      db.run("INSERT INTO borrowers VALUES (?, ?, ?, ?, ?, ?)",
             {std::string(id), std::string(name), std::string(phone), std::string(email), ago(90), pw});

    auto title = [&](const std::string& id) { return db.one("SELECT title FROM books WHERE id = ?", {id})["title"].get<std::string>(); };
    auto name = [&](const std::string& id) { return db.one("SELECT name FROM borrowers WHERE id = ?", {id})["name"].get<std::string>(); };

    // id, book, borrower, issued N days ago, loan length, returned N days ago (-1 = still out)
    const std::tuple<int, const char*, const char*, int, int, int> loans[] = {
      {1, "B105", "M001", 40, 14, 30}, {2, "B101", "M002", 35, 14, 21}, {3, "B106", "M003", 28, 14, 14},
      {4, "B103", "M004", 20, 14, 9},  {5, "B108", "M005", 18, 14, 6},  {6, "B101", "M001", 12, 14, -1},
      {7, "B103", "M002", 10, 7, -1},  {8, "B103", "M003", 8, 14, -1},  {9, "B110", "M006", 6, 14, -1},
      {10, "B107", "M004", 20, 14, -1}, {11, "B105", "M005", 3, 14, -1}, {12, "B101", "M006", 1, 14, -1}};
    for (auto& [n, b, m, issuedAgo, len, retAgo] : loans) {
      std::string id = std::to_string(n);
      while (id.size() < 4) id = "0" + id;
      db.run("INSERT INTO loans VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
             {"L" + id, std::string(b), std::string(m), title(b), name(m), ago(issuedAgo),
              addDays(ago(issuedAgo), len), retAgo < 0 ? Value(nullptr) : Value(ago(retAgo))});
    }

    // A couple of pending requests so the librarian has something to approve.
    db.run("INSERT INTO requests (book_id, borrower_id, book_title, borrower_name, requested) VALUES (?, ?, ?, ?, ?)",
           {std::string("B108"), std::string("M003"), title("B108"), name("M003"), ago(1)});
    db.run("INSERT INTO requests (book_id, borrower_id, book_title, borrower_name, requested) VALUES (?, ?, ?, ?, ?)",
           {std::string("B102"), std::string("M006"), title("B102"), name("M006"), today});

    const long long h = 3600000, now = nowMs();
    const std::tuple<long long, const char*, const char*> acts[] = {
      {now - 98 * h, "issue", "Issued <b>Sapiens</b> to Karthik Selvam"},
      {now - 74 * h, "issue", "Issued <b>Wings of Fire</b> to Meena Joseph"},
      {now - 50 * h, "return", "<b>Atomic Habits</b> returned by Meena Joseph"},
      {now - 26 * h, "issue", "Issued <b>Clean Code</b> to Rahul Nair"},
      {now - 20 * h, "request", "Divya Shankar requested <b>Atomic Habits</b>"},
      {now - 2 * h, "request", "Rahul Nair requested <b>The Pragmatic Programmer</b>"}};
    for (auto& [t, type, text] : acts)
      db.run("INSERT INTO activity (t, type, text) VALUES (?, ?, ?)", {t, std::string(type), std::string(text)});
    db.exec("COMMIT");
  } catch (...) {
    db.exec("ROLLBACK");
    throw;
  }
}
