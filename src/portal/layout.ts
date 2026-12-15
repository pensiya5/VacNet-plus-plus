/** The saved portal page exposes these two sibling columns inside the review layout. */
export function findReviewLayout(document: Document): HTMLElement | null {
  const layout = document.querySelector<HTMLElement>('.page-container .review-layout');
  if (!layout?.querySelector(':scope > .video-column') || !layout.querySelector(':scope > .verdict-column')) return null;
  return layout;
}
