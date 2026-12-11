// The /download page: shows the newest version of each direct build from its update feed (the
// same latest.json the desktop apps update from, docs/adr/0010), with its installer link.
for (const section of document.querySelectorAll(".chainsaw-download")) {
  const status = section.querySelector(".chainsaw-download-status");
  fetch(section.dataset.feed, { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
    .then((feed) => {
      const version = String(feed.version).replace(/^v/, "");
      const windows = feed.platforms && feed.platforms["windows-x86_64"];
      const file = section.dataset.file
        ? section.dataset.file.replaceAll("{version}", version)
        : windows && windows.url;
      if (!file) throw new Error("no installer in the feed");
      const link = document.createElement("a");
      link.className = "wp-element-button";
      link.href = file;
      link.textContent = `Download version ${version}`;
      status.replaceWith(link);
    })
    .catch(() => {
      status.textContent = "Not released yet. Check back soon.";
    });
}
