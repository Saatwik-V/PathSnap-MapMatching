import '@testing-library/jest-dom/vitest';

// jsdom does not implement scrolling; the app scrolls to the top when a section opens.
window.scrollTo = () => {};
