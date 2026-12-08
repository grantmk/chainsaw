// Reads the newest sign-in code from Mailpit (Android emulator reaches the host at 10.0.2.2).
const host = maestro.platform === "android" ? "http://10.0.2.2:8025" : "http://localhost:8025";
const list = json(http.get(`${host}/api/v1/messages`).body);
const message = json(http.get(`${host}/api/v1/message/${list.messages[0].ID}`).body);
output.code = message.Text.match(/\b(\d{6})\b/)[1];
