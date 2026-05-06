/**
 * Application entry point. Imports the global stylesheet and all Lit web
 * components so they register their custom element tags before the HTML
 * template references them. No runtime logic — side-effect imports only.
 */
import './styles.css';
import './components/app-shell';
import './components/pre-session-view';
import './components/live-session-view';
import './components/post-session-view';
