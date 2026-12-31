if (location.hash === "#reports") {
  document.getElementById("title").textContent = "Hornwall now sends reports and logs";
  document.getElementById("sub").textContent = "This changed in this update. Please read what it means for you.";
}

document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
