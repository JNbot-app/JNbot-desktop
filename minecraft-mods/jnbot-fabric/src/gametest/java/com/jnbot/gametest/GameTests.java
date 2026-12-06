package com.jnbot.gametest;

/** Run one capture with JNBOT_GAMETEST=<name> (e.g. structures); all of them run without it. */
final class GameTests {
  private GameTests() {}

  static boolean selected(String name) {
    String only = System.getenv("JNBOT_GAMETEST");
    return only == null || only.isBlank() || only.equals(name);
  }
}
