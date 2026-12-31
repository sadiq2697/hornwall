if (location.hash === "#reports") {
  document.getElementById("title").textContent = "Hornwall can now send error reports";
  document.getElementById("sub").textContent = "This is new in this update. Please read what it means for you.";
}

document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
