// Vitest setup (client).
//
// Some suites compile JSX with the classic runtime (React.createElement) while
// their imports are elided by the transform, leaving `React` undefined at run
// time. Exposing React once here keeps both runtimes working without touching
// any component or test.
import React from "react";

globalThis.React = React;
if (typeof window !== "undefined") {
  window.React = React;
}
