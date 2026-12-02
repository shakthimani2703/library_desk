# ---------- Stage 1: compile the C++ server ----------
FROM ubuntu:24.04 AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ cmake make libsqlite3-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY CMakeLists.txt .
COPY src src
COPY third_party third_party
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j

# ---------- Stage 2: small image that just runs it ----------
FROM ubuntu:24.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends libsqlite3-0 tzdata \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/build/library_desk .
COPY public public

# TZ decides what "today" means for due dates — change it to your time zone if needed.
ENV PORT=8080 \
    DB_PATH=/app/data/library.db \
    TZ=Asia/Kolkata
EXPOSE 8080
CMD ["./library_desk"]
