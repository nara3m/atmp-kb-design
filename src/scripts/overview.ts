// Switches the map between its two layers and its two regions. No map library is needed.
document.querySelectorAll<HTMLElement>(".map").forEach((map) => {
  const wire = (attribute: "dataset" | "region") => {
    const buttons = map.querySelectorAll<HTMLButtonElement>(`[data-${attribute}-button]`);
    buttons.forEach((button) => {
      button.addEventListener("click", () => {
        map.dataset[attribute] = button.getAttribute(`data-${attribute}-button`) || "";
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      });
    });
  };
  wire("dataset");
  wire("region");
});
