cmake_minimum_required(VERSION 3.16)
project(LibraryDesk CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(SQLite3 REQUIRED)
find_package(Threads REQUIRED)

add_executable(library_desk src/main.cpp)
target_link_libraries(library_desk PRIVATE SQLite::SQLite3 Threads::Threads)
