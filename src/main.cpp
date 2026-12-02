// Library Desk — C++ web server
//   * cpp-httplib serves the website (public/) and a JSON API (/api/...)
//   * SQLite stores books, borrowers, loans, requests and login sessions
//   * Two portals: librarian (staff) and borrower (members)

#include <filesystem>
#include <functional>
#include <iostream>
#include <optional>
#include <regex>

#include "../third_party/httplib.h"
#include "database.hpp"
#include "schema.hpp"
#include "util.hpp"

namespace fs = std::filesystem;
using httplib::Request;
using httplib::Response;

static std::string envOr(const char* key, const std::string& fallback) {
  const char* v = std::getenv(key);
  return v && *v ? v : fallback;
}

static std::unique_ptr<Database> dbPtr;
static Database& db() { return *dbPtr; }

/* ============================================================
   Sessions (cookie "ld_session" → row in sessions table)
   ============================================================ */
static const char* COOKIE = "ld_session";
static const long long SESSION_SECONDS = 12 * 3600;

struct Session {
  std::string role;    // "librarian" or "borrower"
  std::string userId;  // username or borrower ID
  std::string name;
};

static std::string cookieValue(const Request& req, const std::string& key) {
  std::string header = req.get_header_value("Cookie");
  std::regex re("(?:^|;\\s*)" + key + "=([^;]*)");
  std::smatch m;
  return std::regex_search(header, m, re) ? m[1].str() : "";
}

static std::optional<Session> currentSession(const Request& req) {
  std::string token = cookieValue(req, COOKIE);
  if (token.empty()) return std::nullopt;
  long long now = nowMs() / 1000;
  json s = db().one("SELECT role, user_id AS userId FROM sessions WHERE token = ? AND expires > ?", {token, now});
  if (s.is_null()) return std::nullopt;
  std::string role = s["role"], id = s["userId"];
  json u = role == "librarian" ? db().one("SELECT name FROM librarians WHERE username = ?", {id})
                               : db().one("SELECT name FROM borrowers WHERE id = ?", {id});
  if (u.is_null()) return std::nullopt;
  return Session{role, id, u["name"]};
}

static void setSessionCookie(const Request& req, Response& res, const std::string& token, long long maxAge) {
  // "Secure" only when the site is reached over HTTPS (true on Render, false on localhost).
  bool https = req.get_header_value("X-Forwarded-Proto") == "https";
  res.set_header("Set-Cookie", std::string(COOKIE) + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
                                   std::to_string(maxAge) + (https ? "; Secure" : ""));
}

/* ============================================================
   Request plumbing
   ============================================================ */
static void sendJson(Response& res, const json& body, int status = 200) {
  res.status = status;
  res.set_header("Cache-Control", "no-store");
  res.set_content(body.dump(), "application/json");
}

static json body(const Request& req) {
  if (req.body.empty()) return json::object();
  json j = json::parse(req.body);  // throws on bad JSON → 400
  if (!j.is_object()) fail(400, "Expected a JSON object.");
  return j;
}

static std::string str(const json& j, const char* key) {
  if (!j.contains(key) || j[key].is_null()) return "";
  if (j[key].is_string()) return trim(j[key].get<std::string>());
  if (j[key].is_number()) return j[key].dump();
  return "";
}

enum class Need { Anyone, Librarian, Borrower };
using Handler = std::function<void(const Request&, Response&, const Session*)>;

// Wraps every API route: one request at a time on the DB, role check, errors → JSON.
static httplib::Server::Handler api(Need need, Handler h) {
  return [need, h](const Request& req, Response& res) {
    std::lock_guard<std::recursive_mutex> lock(db().mtx);
    try {
      // Changing requests must be JSON — a basic guard against cross-site form posts.
      if (req.method != "GET" && req.get_header_value("Content-Type").find("application/json") == std::string::npos)
        fail(415, "Send requests as JSON.");
      std::optional<Session> s;
      if (need != Need::Anyone) {
        s = currentSession(req);
        if (!s) fail(401, "Please sign in again.");
        if (need == Need::Librarian && s->role != "librarian") fail(403, "Librarians only.");
        if (need == Need::Borrower && s->role != "borrower") fail(403, "Borrowers only.");
      }
      h(req, res, s ? &*s : nullptr);
    } catch (const ApiError& e) {
      sendJson(res, {{"error", e.message}}, e.status);
    } catch (const json::exception&) {
      sendJson(res, {{"error", "The request data was not valid."}}, 400);
    } catch (const std::exception& e) {
      std::cerr << "Server error: " << e.what() << "\n";
      sendJson(res, {{"error", "Something went wrong on the server."}}, 500);
    }
  };
}

static void ok(Response& res, const std::string& message = "", json extra = json::object()) {
  extra["ok"] = true;
  if (!message.empty()) extra["message"] = message;
  sendJson(res, extra);
}

/* ============================================================
   Shared lending logic
   ============================================================ */
static long long outCount(const std::string& bookId) {
  return db().scalar("SELECT COUNT(*) FROM loans WHERE book_id = ? AND returned IS NULL", {bookId});
}

static json requireBook(const std::string& id) {
  json b = db().one("SELECT * FROM books WHERE id = ?", {id});
  if (b.is_null()) fail(404, "That book doesn't exist.");
  return b;
}

static json requireBorrower(const std::string& id) {
  json m = db().one("SELECT id, name, phone, email, joined FROM borrowers WHERE id = ?", {id});
  if (m.is_null()) fail(404, "That borrower doesn't exist.");
  return m;
}

// Creates a loan after checking availability, duplicates and dates. Returns the new loan ID.
static std::string issueBook(const std::string& bookId, const std::string& borrowerId, std::string issued, std::string due) {
  json b = requireBook(bookId);
  json m = requireBorrower(borrowerId);
  const std::string today = todayISO();
  if (issued.empty()) issued = today;
  if (!isISODate(issued)) fail(400, "Issue date isn't a valid date.");
  if (issued > today) fail(400, "Issue date can't be in the future.");
  if (due.empty()) due = addDays(issued, LOAN_DAYS);
  if (!isISODate(due)) fail(400, "Due date isn't a valid date.");
  if (due < issued) fail(400, "Due date can't be before the issue date.");
  if (b["total"].get<long long>() - outCount(bookId) <= 0)
    fail(409, "No copies of \"" + b["title"].get<std::string>() + "\" are available right now.");
  if (db().scalar("SELECT COUNT(*) FROM loans WHERE book_id = ? AND borrower_id = ? AND returned IS NULL", {bookId, borrowerId}))
    fail(409, m["name"].get<std::string>() + " already has this book.");

  std::string id = nextId(db(), "loans", "L", 4);
  db().run("INSERT INTO loans VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
           {id, bookId, borrowerId, b["title"].get<std::string>(), m["name"].get<std::string>(), issued, due});
  // A pending request for the same book by the same borrower is now fulfilled.
  db().run("UPDATE requests SET status = 'approved', decided = ?, loan_id = ? "
           "WHERE book_id = ? AND borrower_id = ? AND status = 'pending'",
           {today, id, bookId, borrowerId});
  logActivity(db(), "issue", "Issued <b>" + htmlEsc(b["title"]) + "</b> to " + htmlEsc(m["name"]) +
                                 " · due " + due);
  return id;
}

static const char* LOAN_COLS =
    "id, book_id AS bookId, borrower_id AS borrowerId, book_title AS bookTitle, "
    "borrower_name AS borrowerName, issued, due, returned";
static const char* REQ_COLS =
    "id, book_id AS bookId, borrower_id AS borrowerId, book_title AS bookTitle, "
    "borrower_name AS borrowerName, requested, status, note, decided, loan_id AS loanId";

/* ============================================================
   Routes
   ============================================================ */
static void registerRoutes(httplib::Server& svr) {
  /* ---------- auth ---------- */
  svr.Post("/api/login", api(Need::Anyone, [](const Request& req, Response& res, const Session*) {
    json d = body(req);
    std::string role = str(d, "role"), user = str(d, "username"), pass = d.value("password", "");
    if (user.empty() || pass.empty()) fail(400, "Enter your ID and password.");

    std::string userId, name, stored;
    if (role == "librarian") {
      json u = db().one("SELECT username, name, password FROM librarians WHERE username = ?", {user});
      if (!u.is_null()) { userId = u["username"]; name = u["name"]; stored = u["password"]; }
    } else if (role == "borrower") {
      // Borrowers can use their member ID (M001) or their email.
      json u = db().one("SELECT id, name, password FROM borrowers WHERE id = ? OR (email <> '' AND lower(email) = lower(?))",
                        {upper(user), user});
      if (!u.is_null()) { userId = u["id"]; name = u["name"]; stored = u["password"]; }
    } else {
      fail(400, "Choose the librarian or borrower portal.");
    }
    if (stored.empty() || !checkPassword(pass, stored)) fail(401, "That ID and password don't match.");

    std::string token = randomHex(32);
    long long now = nowMs() / 1000;
    db().run("DELETE FROM sessions WHERE expires < ?", {now});
    db().run("INSERT INTO sessions VALUES (?, ?, ?, ?)", {token, role, userId, now + SESSION_SECONDS});
    setSessionCookie(req, res, token, SESSION_SECONDS);
    ok(res, "", {{"role", role}, {"id", userId}, {"name", name}});
  }));

  svr.Post("/api/logout", api(Need::Anyone, [](const Request& req, Response& res, const Session*) {
    db().run("DELETE FROM sessions WHERE token = ?", {cookieValue(req, COOKIE)});
    setSessionCookie(req, res, "", 0);
    ok(res);
  }));

  svr.Get("/api/me", api(Need::Anyone, [](const Request& req, Response& res, const Session*) {
    auto s = currentSession(req);
    if (!s) return sendJson(res, {{"signedIn", false}});
    sendJson(res, {{"signedIn", true}, {"role", s->role}, {"id", s->userId}, {"name", s->name}});
  }));

  /* ---------- librarian: everything in one snapshot ---------- */
  svr.Get("/api/staff/state", api(Need::Librarian, [](const Request&, Response& res, const Session* s) {
    sendJson(res, {
      {"today", todayISO()},
      {"loanDays", LOAN_DAYS},
      {"me", {{"id", s->userId}, {"name", s->name}}},
      {"books", db().query("SELECT b.*, (SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned IS NULL) AS out "
                           "FROM books b ORDER BY b.id")},
      {"borrowers", db().query("SELECT id, name, phone, email, joined FROM borrowers ORDER BY id")},
      {"loans", db().query(std::string("SELECT ") + LOAN_COLS + " FROM loans ORDER BY id")},
      {"requests", db().query(std::string("SELECT ") + REQ_COLS + " FROM requests ORDER BY id DESC LIMIT 200")},
      {"activity", db().query("SELECT t, type, text FROM activity ORDER BY id DESC LIMIT 60")},
    });
  }));

  /* ---------- librarian: books ---------- */
  svr.Post("/api/books", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    json d = body(req);
    std::string id = upper(str(d, "id")), title = str(d, "title");
    long long total = std::atoll(str(d, "total").c_str());
    if (id.empty()) fail(400, "Book ID is required.");
    if (title.empty()) fail(400, "Title is required.");
    if (total < 1) fail(400, "Number of copies must be at least 1.");
    if (!db().one("SELECT id FROM books WHERE id = ?", {id}).is_null()) fail(409, "A book with ID " + id + " already exists.");
    db().run("INSERT INTO books VALUES (?, ?, ?, ?, ?, ?)", {id, title, str(d, "author"), str(d, "category"), total, todayISO()});
    logActivity(db(), "book", "Added <b>" + htmlEsc(title) + "</b> (" + std::to_string(total) + (total == 1 ? " copy)" : " copies)"));
    ok(res, "Added <b>" + htmlEsc(title) + "</b> to the catalogue");
  }));

  svr.Put(R"(/api/books/([^/]+))", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    requireBook(id);
    json d = body(req);
    std::string title = str(d, "title");
    long long total = std::atoll(str(d, "total").c_str()), out = outCount(id);
    if (title.empty()) fail(400, "Title is required.");
    if (total < 1) fail(400, "Number of copies must be at least 1.");
    if (total < out) fail(400, std::to_string(out) + " copies are issued right now, so the total can't be less than " + std::to_string(out) + ".");
    db().run("UPDATE books SET title = ?, author = ?, category = ?, total = ? WHERE id = ?",
             {title, str(d, "author"), str(d, "category"), total, id});
    db().run("UPDATE loans SET book_title = ? WHERE book_id = ?", {title, id});
    db().run("UPDATE requests SET book_title = ? WHERE book_id = ?", {title, id});
    logActivity(db(), "book", "Updated <b>" + htmlEsc(title) + "</b>");
    ok(res, "Saved changes to <b>" + htmlEsc(title) + "</b>");
  }));

  svr.Delete(R"(/api/books/([^/]+))", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    json b = requireBook(id);
    if (outCount(id) > 0) fail(409, "Can't remove this book while copies are issued.");
    db().run("DELETE FROM books WHERE id = ?", {id});
    db().run("UPDATE requests SET status = 'cancelled', note = 'Book removed from catalogue', decided = ? "
             "WHERE book_id = ? AND status = 'pending'", {todayISO(), id});
    logActivity(db(), "del", "Removed <b>" + htmlEsc(b["title"]) + "</b> from the catalogue");
    ok(res, "Removed <b>" + htmlEsc(b["title"]) + "</b>");
  }));

  /* ---------- librarian: borrowers ---------- */
  svr.Post("/api/borrowers", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    json d = body(req);
    std::string id = upper(str(d, "id")), name = str(d, "name"), phone = str(d, "phone"), email = str(d, "email");
    std::string pass = d.value("password", "");
    if (id.empty()) fail(400, "Borrower ID is required.");
    if (name.empty()) fail(400, "Name is required.");
    if (phone.empty()) fail(400, "A phone number is required.");
    if (!email.empty() && !std::regex_match(email, std::regex(R"(\S+@\S+\.\S+)"))) fail(400, "That email address doesn't look right.");
    if (pass.size() < 6) fail(400, "Give the borrower a password of at least 6 characters.");
    if (!db().one("SELECT id FROM borrowers WHERE id = ?", {id}).is_null()) fail(409, "Borrower ID " + id + " is already taken.");
    db().run("INSERT INTO borrowers VALUES (?, ?, ?, ?, ?, ?)", {id, name, phone, email, todayISO(), hashPassword(pass)});
    logActivity(db(), "book", "Registered borrower <b>" + htmlEsc(name) + "</b>");
    ok(res, "Registered <b>" + htmlEsc(name) + "</b> — they can sign in as " + htmlEsc(id));
  }));

  svr.Put(R"(/api/borrowers/([^/]+))", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    requireBorrower(id);
    json d = body(req);
    std::string name = str(d, "name"), phone = str(d, "phone"), email = str(d, "email"), pass = d.value("password", "");
    if (name.empty()) fail(400, "Name is required.");
    if (phone.empty()) fail(400, "A phone number is required.");
    if (!email.empty() && !std::regex_match(email, std::regex(R"(\S+@\S+\.\S+)"))) fail(400, "That email address doesn't look right.");
    if (!pass.empty() && pass.size() < 6) fail(400, "New password must be at least 6 characters.");
    db().run("UPDATE borrowers SET name = ?, phone = ?, email = ? WHERE id = ?", {name, phone, email, id});
    if (!pass.empty()) {
      db().run("UPDATE borrowers SET password = ? WHERE id = ?", {hashPassword(pass), id});
      db().run("DELETE FROM sessions WHERE role = 'borrower' AND user_id = ?", {id});
    }
    db().run("UPDATE loans SET borrower_name = ? WHERE borrower_id = ?", {name, id});
    db().run("UPDATE requests SET borrower_name = ? WHERE borrower_id = ?", {name, id});
    ok(res, "Saved changes to <b>" + htmlEsc(name) + "</b>" + (pass.empty() ? "" : " · password reset"));
  }));

  svr.Delete(R"(/api/borrowers/([^/]+))", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    json m = requireBorrower(id);
    long long holding = db().scalar("SELECT COUNT(*) FROM loans WHERE borrower_id = ? AND returned IS NULL", {id});
    if (holding) fail(409, m["name"].get<std::string>() + " still has " + plural(holding, "book") + " to return.");
    db().run("DELETE FROM borrowers WHERE id = ?", {id});
    db().run("DELETE FROM sessions WHERE role = 'borrower' AND user_id = ?", {id});
    db().run("UPDATE requests SET status = 'cancelled', note = 'Borrower removed', decided = ? "
             "WHERE borrower_id = ? AND status = 'pending'", {todayISO(), id});
    logActivity(db(), "del", "Removed borrower <b>" + htmlEsc(m["name"]) + "</b>");
    ok(res, "Removed <b>" + htmlEsc(m["name"]) + "</b>");
  }));

  /* ---------- librarian: loans & due dates ---------- */
  svr.Post("/api/loans", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    json d = body(req);
    std::string bookId = str(d, "bookId"), borrowerId = str(d, "borrowerId");
    if (bookId.empty()) fail(400, "Choose a book.");
    if (borrowerId.empty()) fail(400, "Choose a borrower.");
    issueBook(bookId, borrowerId, str(d, "issued"), str(d, "due"));
    json b = requireBook(bookId), m = requireBorrower(borrowerId);
    long long left = b["total"].get<long long>() - outCount(bookId);
    ok(res, "Issued <b>" + htmlEsc(b["title"]) + "</b> to " + htmlEsc(m["name"]) + " · " + std::to_string(left) + " left");
  }));

  svr.Post(R"(/api/loans/([^/]+)/return)", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    json l = db().one(std::string("SELECT ") + LOAN_COLS + " FROM loans WHERE id = ?", {id});
    if (l.is_null()) fail(404, "That loan doesn't exist.");
    if (!l["returned"].is_null()) fail(409, "This book was already returned.");
    std::string today = todayISO();
    db().run("UPDATE loans SET returned = ? WHERE id = ?", {today, id});
    std::string late = l["due"].get<std::string>() < today ? " (late)" : "";
    logActivity(db(), "return", "<b>" + htmlEsc(l["bookTitle"]) + "</b> returned by " + htmlEsc(l["borrowerName"]) + late);
    ok(res, "Returned <b>" + htmlEsc(l["bookTitle"]) + "</b>" + late);
  }));

  svr.Put(R"(/api/loans/([^/]+)/due)", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    std::string id = req.matches[1];
    json l = db().one(std::string("SELECT ") + LOAN_COLS + " FROM loans WHERE id = ?", {id});
    if (l.is_null()) fail(404, "That loan doesn't exist.");
    if (!l["returned"].is_null()) fail(409, "This book has already been returned.");
    std::string due = str(body(req), "due");
    if (!isISODate(due)) fail(400, "Pick a valid due date.");
    if (due < l["issued"].get<std::string>()) fail(400, "Due date can't be before the issue date.");
    db().run("UPDATE loans SET due = ? WHERE id = ?", {due, id});
    logActivity(db(), "issue", "Due date for <b>" + htmlEsc(l["bookTitle"]) + "</b> (" + htmlEsc(l["borrowerName"]) + ") set to " + due);
    ok(res, "Due date updated to " + due);
  }));

  /* ---------- librarian: borrower requests ---------- */
  svr.Post(R"(/api/requests/(\d+)/approve)", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    long long id = std::stoll(req.matches[1]);
    json r = db().one(std::string("SELECT ") + REQ_COLS + " FROM requests WHERE id = ?", {id});
    if (r.is_null()) fail(404, "That request doesn't exist.");
    if (r["status"] != "pending") fail(409, "This request was already handled.");
    json d = body(req);
    issueBook(r["bookId"], r["borrowerId"], "", str(d, "due"));  // also marks the request approved
    ok(res, "Approved — <b>" + htmlEsc(r["bookTitle"]) + "</b> issued to " + htmlEsc(r["borrowerName"]));
  }));

  svr.Post(R"(/api/requests/(\d+)/reject)", api(Need::Librarian, [](const Request& req, Response& res, const Session*) {
    long long id = std::stoll(req.matches[1]);
    json r = db().one(std::string("SELECT ") + REQ_COLS + " FROM requests WHERE id = ?", {id});
    if (r.is_null()) fail(404, "That request doesn't exist.");
    if (r["status"] != "pending") fail(409, "This request was already handled.");
    std::string note = str(body(req), "note");
    db().run("UPDATE requests SET status = 'rejected', note = ?, decided = ? WHERE id = ?", {note, todayISO(), id});
    logActivity(db(), "del", "Declined " + htmlEsc(r["borrowerName"]) + "'s request for <b>" + htmlEsc(r["bookTitle"]) + "</b>");
    ok(res, "Request declined");
  }));

  svr.Post("/api/reset", api(Need::Librarian, [](const Request&, Response& res, const Session*) {
    seedSampleData(db());
    ok(res, "Sample data restored");
  }));

  /* ---------- borrower portal ---------- */
  svr.Get("/api/my/state", api(Need::Borrower, [](const Request&, Response& res, const Session* s) {
    // Borrowers see availability counts only — never who holds a book.
    sendJson(res, {
      {"today", todayISO()},
      {"maxBooks", MAX_BOOKS},
      {"me", requireBorrower(s->userId)},
      {"books", db().query("SELECT b.id, b.title, b.author, b.category, b.total, "
                           "b.total - (SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned IS NULL) AS available "
                           "FROM books b ORDER BY b.title")},
      {"loans", db().query(std::string("SELECT ") + LOAN_COLS + " FROM loans WHERE borrower_id = ? ORDER BY issued DESC", {s->userId})},
      {"requests", db().query(std::string("SELECT ") + REQ_COLS + " FROM requests WHERE borrower_id = ? ORDER BY id DESC LIMIT 30", {s->userId})},
    });
  }));

  svr.Post("/api/my/requests", api(Need::Borrower, [](const Request& req, Response& res, const Session* s) {
    std::string bookId = str(body(req), "bookId");
    json b = requireBook(bookId);
    if (b["total"].get<long long>() - outCount(bookId) <= 0) fail(409, "Sorry, every copy of this book is out right now.");
    if (db().scalar("SELECT COUNT(*) FROM loans WHERE book_id = ? AND borrower_id = ? AND returned IS NULL", {bookId, s->userId}))
      fail(409, "You already have this book.");
    if (db().scalar("SELECT COUNT(*) FROM requests WHERE book_id = ? AND borrower_id = ? AND status = 'pending'", {bookId, s->userId}))
      fail(409, "You've already requested this book.");
    long long busy = db().scalar("SELECT COUNT(*) FROM loans WHERE borrower_id = ? AND returned IS NULL", {s->userId}) +
                     db().scalar("SELECT COUNT(*) FROM requests WHERE borrower_id = ? AND status = 'pending'", {s->userId});
    if (busy >= MAX_BOOKS)
      fail(409, "You can hold or request up to " + std::to_string(MAX_BOOKS) + " books at a time. Return or cancel one first.");
    db().run("INSERT INTO requests (book_id, borrower_id, book_title, borrower_name, requested) VALUES (?, ?, ?, ?, ?)",
             {bookId, s->userId, b["title"].get<std::string>(), s->name, todayISO()});
    logActivity(db(), "request", htmlEsc(s->name) + " requested <b>" + htmlEsc(b["title"]) + "</b>");
    ok(res, "Requested <b>" + htmlEsc(b["title"]) + "</b>. Collect it from the desk once it's approved.");
  }));

  svr.Post(R"(/api/my/requests/(\d+)/cancel)", api(Need::Borrower, [](const Request& req, Response& res, const Session* s) {
    long long id = std::stoll(req.matches[1]);
    json r = db().one(std::string("SELECT ") + REQ_COLS + " FROM requests WHERE id = ? AND borrower_id = ?", {id, s->userId});
    if (r.is_null()) fail(404, "That request doesn't exist.");
    if (r["status"] != "pending") fail(409, "Only pending requests can be cancelled.");
    db().run("UPDATE requests SET status = 'cancelled', note = 'Cancelled by borrower', decided = ? WHERE id = ?", {todayISO(), id});
    logActivity(db(), "del", htmlEsc(s->name) + " cancelled their request for <b>" + htmlEsc(r["bookTitle"]) + "</b>");
    ok(res, "Request cancelled");
  }));

  svr.Post("/api/my/password", api(Need::Borrower, [](const Request& req, Response& res, const Session* s) {
    json d = body(req);
    std::string current = d.value("current", ""), next = d.value("next", "");
    json u = db().one("SELECT password FROM borrowers WHERE id = ?", {s->userId});
    if (!checkPassword(current, u["password"])) fail(400, "Your current password isn't right.");
    if (next.size() < 6) fail(400, "New password must be at least 6 characters.");
    db().run("UPDATE borrowers SET password = ? WHERE id = ?", {hashPassword(next), s->userId});
    ok(res, "Password changed");
  }));

  svr.Get("/healthz", [](const Request&, Response& res) { res.set_content("ok", "text/plain"); });
}

/* ============================================================
   main
   ============================================================ */
int main() {
  const std::string dbPath = envOr("DB_PATH", "data/library.db");
  const std::string publicDir = envOr("PUBLIC_DIR", "public");
  const int port = std::stoi(envOr("PORT", "8080"));

  if (auto parent = fs::path(dbPath).parent_path(); !parent.empty()) fs::create_directories(parent);
  dbPtr = std::make_unique<Database>(dbPath);
  createSchema(db());
  ensureLibrarian(db());
  if (db().scalar("SELECT COUNT(*) FROM books") == 0 && db().scalar("SELECT COUNT(*) FROM borrowers") == 0) {
    seedSampleData(db());
    std::cout << "Empty database — loaded sample data.\n";
  }

  httplib::Server svr;
  svr.set_default_headers({{"X-Content-Type-Options", "nosniff"},
                           {"X-Frame-Options", "SAMEORIGIN"},
                           {"Referrer-Policy", "same-origin"}});
  registerRoutes(svr);

  if (!svr.set_mount_point("/", publicDir)) {
    std::cerr << "Can't find the website folder: " << publicDir << "\n";
    return 1;
  }
  svr.set_file_request_handler([](const Request&, Response& res) {
    res.set_header("Cache-Control", "no-cache");
  });
  svr.set_error_handler([](const Request& req, Response& res) {
    if (req.path.rfind("/api/", 0) == 0 && res.body.empty())
      res.set_content(json{{"error", "Not found."}}.dump(), "application/json");
  });

  std::cout << "Library Desk running on http://localhost:" << port << "\n";
  if (!svr.listen("0.0.0.0", port)) {
    std::cerr << "Couldn't start on port " << port << " (is it already in use?)\n";
    return 1;
  }
}
