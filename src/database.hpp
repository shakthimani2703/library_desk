// Thin RAII wrapper around SQLite with prepared statements.
// Every value is bound as a parameter, so user input never becomes SQL.
#pragma once
#include <sqlite3.h>

#include <mutex>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

#include "../third_party/json.hpp"

using json = nlohmann::json;
using Value = std::variant<std::nullptr_t, long long, std::string>;

class Database {
 public:
  std::recursive_mutex mtx;  // one request touches the DB at a time

  explicit Database(const std::string& path) {
    if (sqlite3_open(path.c_str(), &h_) != SQLITE_OK)
      throw std::runtime_error("Cannot open database: " + path);
    exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  }
  ~Database() { sqlite3_close(h_); }
  Database(const Database&) = delete;
  Database& operator=(const Database&) = delete;

  void exec(const std::string& sql) {
    char* err = nullptr;
    if (sqlite3_exec(h_, sql.c_str(), nullptr, nullptr, &err) != SQLITE_OK) {
      std::string msg = err ? err : "unknown error";
      sqlite3_free(err);
      throw std::runtime_error("SQL error: " + msg);
    }
  }

  // SELECT → JSON array of objects keyed by column name (use "AS camelCase" in SQL).
  json query(const std::string& sql, const std::vector<Value>& params = {}) {
    Stmt st(h_, sql);
    bind(st.s, params);
    json rows = json::array();
    int rc;
    while ((rc = sqlite3_step(st.s)) == SQLITE_ROW) {
      json row = json::object();
      int n = sqlite3_column_count(st.s);
      for (int i = 0; i < n; ++i) {
        const char* name = sqlite3_column_name(st.s, i);
        switch (sqlite3_column_type(st.s, i)) {
          case SQLITE_INTEGER: row[name] = sqlite3_column_int64(st.s, i); break;
          case SQLITE_FLOAT: row[name] = sqlite3_column_double(st.s, i); break;
          case SQLITE_NULL: row[name] = nullptr; break;
          default: row[name] = reinterpret_cast<const char*>(sqlite3_column_text(st.s, i));
        }
      }
      rows.push_back(std::move(row));
    }
    if (rc != SQLITE_DONE) throw std::runtime_error(std::string("SQL error: ") + sqlite3_errmsg(h_));
    return rows;
  }

  json one(const std::string& sql, const std::vector<Value>& params = {}) {
    json r = query(sql, params);
    return r.empty() ? json(nullptr) : r[0];
  }

  long long scalar(const std::string& sql, const std::vector<Value>& params = {}) {
    json r = query(sql, params);
    if (r.empty() || r[0].empty()) return 0;
    auto v = r[0].begin().value();
    return v.is_number() ? v.get<long long>() : 0;
  }

  // INSERT / UPDATE / DELETE → number of rows changed.
  int run(const std::string& sql, const std::vector<Value>& params = {}) {
    Stmt st(h_, sql);
    bind(st.s, params);
    if (sqlite3_step(st.s) != SQLITE_DONE)
      throw std::runtime_error(std::string("SQL error: ") + sqlite3_errmsg(h_));
    return sqlite3_changes(h_);
  }

  long long lastId() { return sqlite3_last_insert_rowid(h_); }

 private:
  sqlite3* h_ = nullptr;

  struct Stmt {
    sqlite3_stmt* s = nullptr;
    Stmt(sqlite3* h, const std::string& sql) {
      if (sqlite3_prepare_v2(h, sql.c_str(), -1, &s, nullptr) != SQLITE_OK)
        throw std::runtime_error(std::string("SQL prepare error: ") + sqlite3_errmsg(h));
    }
    ~Stmt() { sqlite3_finalize(s); }
  };

  static void bind(sqlite3_stmt* s, const std::vector<Value>& params) {
    for (size_t i = 0; i < params.size(); ++i) {
      int idx = static_cast<int>(i + 1);
      const Value& v = params[i];
      if (std::holds_alternative<std::nullptr_t>(v)) sqlite3_bind_null(s, idx);
      else if (auto p = std::get_if<long long>(&v)) sqlite3_bind_int64(s, idx, *p);
      else sqlite3_bind_text(s, idx, std::get<std::string>(v).c_str(), -1, SQLITE_TRANSIENT);
    }
  }
};
