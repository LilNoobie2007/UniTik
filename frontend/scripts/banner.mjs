const R = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RED = "\x1b[38;5;202m"; // UniTik vermilion
const CYAN = "\x1b[36m";
const YELLOW = "\x1b[33m";
const MAGENTA = "\x1b[35m";
const GREEN = "\x1b[32m";

const now = new Date().toLocaleString("en-IN", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

console.log("");
console.log(`${DIM}╭─────────────────────────────────────────────────────────────╮${R}`);
console.log(
  `${DIM}│${R}  ${BOLD}UNITIK DEV STACK${R}  ${DIM}·${R}  ${RED}${BOLD}ADMIT ONE${R}        ${DIM}${now.padStart(18)}${R}  ${DIM}│${R}`
);
console.log(`${DIM}├┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┤${R}`);
console.log(
  `${DIM}│${R}  ${CYAN}${BOLD}WEB   ${R}  http://localhost:3000            ${DIM}Next.js Frontend${R}  ${DIM}│${R}`
);
console.log(
  `${DIM}│${R}  ${YELLOW}${BOLD}ENGINE${R}  http://127.0.0.1:8001            ${DIM}Python PNG + ML ${R}  ${DIM}│${R}`
);
console.log(
  `${DIM}│${R}  ${MAGENTA}${BOLD}RADAR ${R}  http://127.0.0.1:8002            ${DIM}Go Chat & Radar ${R}  ${DIM}│${R}`
);
console.log(
  `${DIM}│${R}  ${GREEN}${BOLD}BFF   ${R}  http://localhost/UniTik/backend  ${DIM}XAMPP PHP/PDO   ${R}  ${DIM}│${R}`
);
console.log(`${DIM}╰─────────────────────────────────────────────────────────────╯${R}`);
console.log("");