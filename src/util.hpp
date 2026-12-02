// Helpers: dates, IDs, HTML escaping, password hashing, random tokens.
#pragma once
#include <cctype>
#include <ctime>
#include <random>
#include <string>

#include "database.hpp"
#include "sha256.hpp"

// An error that should reach the browser as {"error": "..."} with an HTTP status.
struct ApiError {
  int status;
  std::string message;
};
[[noreturn]] inline void fail(int status, const std::string& msg) { throw ApiError{status, msg}; }

/* ---------- dates (YYYY-MM-DD, in the server's TZ) ---------- */
inline std::string isoFromTm(const std::tm& t) {
  char buf[16];
  std::strftime(buf, sizeof buf, "%Y-%m-%d", &t);
  return buf;
}

inline std::string todayISO() {
  std::time_t now = std::time(nullptr);
  std::tm t{};
  localtime_r(&now, &t);
  return isoFromTm(t);
}

inline bool parseISO(const std::string& s, std::tm& t) {
  if (s.size() != 10 || s[4] != '-' || s[7] != '-') return false;
  for (int i : {0, 1, 2, 3, 5, 6, 8, 9})
    if (!std::isdigit(static_cast<unsigned char>(s[i]))) return false;
  t = {};
  t.tm_year = std::stoi(s.substr(0, 4)) - 1900;
  t.tm_mon = std::stoi(s.substr(5, 2)) - 1;
  t.tm_mday = std::stoi(s.substr(8, 2));
  t.tm_hour = 12;
  t.tm_isdst = -1;
  std::tm check = t;
  if (std::mktime(&check) == -1) return false;
  return check.tm_year == t.tm_year && check.tm_mon == t.tm_mon && check.tm_mday == t.tm_mday;
}

inline bool isISODate(const std::string& s) {
  std::tm t{};
  return parseISO(s, t);
}

inline std::string addDays(const std::string& iso, int days) {
  std::tm t{};
  if (!parseISO(iso, t)) return iso;
  t.tm_mday += days;
  std::mktime(&t);
  return isoFromTm(t);
}

inline long long nowMs() {
  return static_cast<long long>(std::time(nullptr)) * 1000;
}

/* ---------- text ---------- */
inline std::string htmlEsc(const std::string& s) {
  std::string out;
  for (char c : s) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      case '\'': out += "&#39;"; break;
      default: out += c;
    }
  }
  return out;
}

inline std::string trim(const std::string& s) {
  size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}

inline std::string upper(std::string s) {
  for (auto& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
  return s;
}

inline std::string plural(long long n, const std::string& word) {
  return std::to_string(n) + " " + word + (n == 1 ? "" : "s");
}

// Next ID like B011 / M007 / L0013, based on the highest number already used.
inline std::string nextId(Database& db, const std::string& table, const std::string& prefix, int width) {
  long long max = 0;
  for (auto& row : db.query("SELECT id FROM " + table)) {
    std::string digits;
    for (char c : row["id"].get<std::string>())
      if (std::isdigit(static_cast<unsigned char>(c))) digits += c;
    if (!digits.empty()) max = std::max(max, std::stoll(digits));
  }
  std::string n = std::to_string(max + 1);
  while (static_cast<int>(n.size()) < width) n = "0" + n;
  return prefix + n;
}

/* ---------- passwords & tokens ---------- */
inline std::string randomHex(size_t bytes) {
  static std::random_device rd;  // backed by /dev/urandom on Linux
  static const char* digits = "0123456789abcdef";
  std::string out;
  for (size_t i = 0; i < bytes; ++i) {
    unsigned v = rd() & 0xff;
    out += digits[v >> 4];
    out += digits[v & 0xf];
  }
  return out;
}

// Stored as "salt$hash". The hash is SHA-256 applied 20,000 times so guessing is slow.
inline std::string hashPassword(const std::string& password, std::string salt = "") {
  if (salt.empty()) salt = randomHex(16);
  std::string h = sha256::hex(salt + ":" + password);
  for (int i = 0; i < 20000; ++i) h = sha256::hex(h + salt);
  return salt + "$" + h;
}

inline bool checkPassword(const std::string& password, const std::string& stored) {
  auto dollar = stored.find('$');
  if (dollar == std::string::npos) return false;
  std::string expected = hashPassword(password, stored.substr(0, dollar));
  if (expected.size() != stored.size()) return false;
  unsigned char diff = 0;  // constant-time compare
  for (size_t i = 0; i < stored.size(); ++i) diff |= static_cast<unsigned char>(expected[i] ^ stored[i]);
  return diff == 0;
}
