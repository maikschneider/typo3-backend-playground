/**
 * <rating-demo-stars>: the star rating of StarRatingElement. FormEngine posts the hidden input; a change event on
 * it (it has data-formengine-validation-rules) lets FormEngine validate the field and mark it as changed, so
 * closing the form asks to save. Rendered in the light DOM, so the backend CSS applies.
 */
class RatingDemoStars extends HTMLElement {
  connectedCallback() {
    this.input = this.querySelector('input[type="hidden"]');
    this.buttons = [...this.querySelectorAll('button[data-value]')];
    for (const button of this.buttons) {
      button.addEventListener('click', () => this.select(Number(button.dataset.value)));
    }
    this.update();
  }

  select(stars) {
    // Clicking the current rating again clears it
    this.input.value = String(Number(this.input.value) === stars ? 0 : stars);
    this.input.dispatchEvent(new Event('change', { bubbles: true }));
    this.update();
  }

  update() {
    const value = Number(this.input.value) || 0;
    for (const button of this.buttons) {
      const active = Number(button.dataset.value) <= value;
      button.classList.toggle('btn-primary', active);
      button.classList.toggle('btn-default', !active);
      button.setAttribute('aria-pressed', String(active));
    }
    this.querySelector('[data-rating-output]').textContent =
      value === 0 ? TYPO3.lang['stars.none'] : TYPO3.lang['stars.value'].replace('%s', String(value));
  }
}

customElements.define('rating-demo-stars', RatingDemoStars);
