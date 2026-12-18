// Copy buttons: <button data-copy="id"> copies the text of the element with that id.
for (const button of document.querySelectorAll("[data-copy]")) {
  button.hidden = !navigator.clipboard;
  button.addEventListener("click", async () => {
    const text = document.getElementById(button.dataset.copy).textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Press Ctrl+C";
      getSelection().selectAllChildren(document.getElementById(button.dataset.copy));
    }
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });
}

// The big links on the journey's chain each play once, the first time they are well in view.
// The tall top margin counts links already scrolled past, so a jump never leaves one unfinished.
const whenSeen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    target.classList.replace("waiting", "play");
    whenSeen.unobserve(target);
  }
}, { rootMargin: "99999px 0px -30% 0px", threshold: 1 });
for (const link of document.querySelectorAll(".chain .link")) {
  link.classList.add("waiting");
  whenSeen.observe(link);
}
