// A stand-in for a part of the app in tests: `serve <port>` answers HTTP until stopped,
// `window` stays up after a ready line, `tunnel` stays up like cloudflared, `fail` exits with an
// error, anything else prints and ends.
import { createServer } from "node:http";

const [mode, port] = process.argv.slice(2);
if (mode === "serve") {
  createServer((_req, res) => {
    res.end("ok");
  }).listen(Number(port), "127.0.0.1", () => {
    console.log("listening");
  });
} else if (mode === "window") {
  // Like cargo launching the desktop app: a progress bar, then the ready line with no newline.
  process.stdout.write("Building [=>  ] 1/2\rBuilding [==> ] 2/2\r");
  process.stdout.write("     Running `target\\debug\\desktop.exe`");
  setInterval(() => undefined, 1000);
} else if (mode === "late") {
  // Up only after a moment, like a server that takes a while to connect.
  setTimeout(() => {
    console.log("INF Registered tunnel connection connIndex=0");
  }, 800);
  setInterval(() => undefined, 1000);
} else if (mode === "dies") {
  // A tunnel that connects, then drops a moment later.
  console.log("INF Registered tunnel connection connIndex=0");
  setTimeout(() => process.exit(1), 1500);
} else if (mode === "tunnel") {
  // Like cloudflared once it's connected; the token arrives in its environment.
  console.log(`token ${process.env.TUNNEL_TOKEN ? "given" : "missing"}`);
  console.log("INF Registered tunnel connection connIndex=0");
  setInterval(() => undefined, 1000);
} else if (mode === "fail") {
  console.log("something went wrong here");
  process.exit(1);
} else {
  console.log("all good");
}
