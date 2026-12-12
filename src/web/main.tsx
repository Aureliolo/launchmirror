import { render } from 'preact';
import { App } from './app';
import './style.css';

const root = document.getElementById('app');
if (root) {
  // The static text in index.html is for crawlers and would sit beside the app.
  root.replaceChildren();
  render(<App />, root);
}
