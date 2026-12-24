// JS/theme.js — Theme toggle for Cramsly
// This file handles switching between light and dark mode.

// Step 1: Check if the user previously picked a theme.
// localStorage is like a tiny database in the browser — 
// it saves small pieces of data that persist even after 
// the user closes the tab. We use it to remember their choice.

var savedTheme = localStorage.getItem("cramsly-theme");

// Step 2: If they picked dark before, apply it immediately.
// We do this BEFORE the page finishes rendering so there's 
// no flash of light mode before dark kicks in.
// document.body won't exist yet when this runs from <head>,
// so we apply it to <html> instead.

if (savedTheme === "dark") {
  document.documentElement.classList.add("dark");
}

// Step 3: Once the page loads, set up the toggle button.
// "DOMContentLoaded" fires when the HTML is fully parsed 
// (but before images finish loading), so the button exists by then.

document.addEventListener("DOMContentLoaded", function () {

  var toggle = document.getElementById("theme-toggle");

  // If there's no toggle button on this page, stop here.
  if (!toggle) return;

  // Update the button text to match the current state.
  if (document.documentElement.classList.contains("dark")) {
    toggle.textContent = "☀️";
  } else {
    toggle.textContent = "🌙";
  }

  // Step 4: When the user clicks the toggle, switch themes.
  toggle.addEventListener("click", function () {

    // .classList.toggle("dark") = if "dark" is there, remove it.
    // If it's not there, add it. One line does both directions.
    document.documentElement.classList.toggle("dark");

    // Check if dark mode is now active after the toggle.
    var isDark = document.documentElement.classList.contains("dark");

    // Update the button icon.
    toggle.textContent = isDark ? "☀️" : "🌙";

    // Save the choice so it persists across pages and sessions.
    localStorage.setItem("cramsly-theme", isDark ? "dark" : "light");
  });
});
