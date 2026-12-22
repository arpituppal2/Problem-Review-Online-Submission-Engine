// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('initial payload boundaries', () => {
  it('keeps the authenticated shell and editor CSS out of the entry module', () => {
    const entry = read('../main.plane.jsx');
    const app = read('../v2/App.jsx');
    const shell = read('../v2/shell/Shell.jsx');

    expect(entry).not.toMatch(/styles\/(plane-shell|write)\.css/);
    expect(app).not.toMatch(/styles\/(shell|editor)\.css|styles\/composer\.css/);
    expect(app).not.toMatch(/styles\/skeleton\.css/);
    expect(app).not.toMatch(/ui\/ui\.css/);
    expect(shell).toMatch(/ui\/ui\.css/);
    expect(read('../v2/ui/Skeleton.jsx')).toMatch(/styles\/skeleton\.css/);
    expect(app).toMatch(/const Shell = lazy\(\(\) => import\('\.\/shell\/Shell\.jsx'\)\)/);
    expect(app).toMatch(/const ErrorPage = lazy\(\(\) => import\('\.\/pages\/ErrorPage\.jsx'\)\)/);
    expect(app).toMatch(/const Placeholder = lazy\(\(\) => import\('\.\/pages\/Placeholder\.jsx'\)\)/);
    expect(app).toMatch(/const ProblemPeekProvider = lazy\(\(\) =>/);
    expect(app).toMatch(/const ConfigProvider = lazy\(\(\) =>/);
    expect(app).toMatch(/modeForPath\(pathname\) === MODE\.PUBLIC/);
    expect(app).not.toMatch(/^import ConfigProvider from/m);
    expect(app).not.toMatch(/^import ErrorPage from/m);
    expect(app).not.toMatch(/^import Placeholder from/m);
    expect(shell).toMatch(/styles\/shell\.css/);
    expect(shell).toMatch(/styles\/editor\.css/);
    expect(shell).toMatch(/styles\/write\.css/);
  });

  it('serves the landing only its cut-down UI fonts and keeps full faces for the app', () => {
    const html = read('../../index.html');
    const publicCss = read('../v2/public/public-pages.css');
    const tokens = read('../styles/tokens.css');
    const fontSize = (name) =>
      fs.statSync(new URL(`../../public/fonts/${name}`, import.meta.url)).size;

    expect(html).not.toMatch(/preload[^>]+(google-sans-flex-latin|geist-mono-latin)\.woff2/);
    expect(publicCss).toMatch(/font-family: "Google Sans Flex Landing"/);
    expect(publicCss).toMatch(/font-family: "Geist Mono Landing"/);
    expect(publicCss).toMatch(/\.v2-mkt[\s\S]*--font:/);
    expect(publicCss).toMatch(/html\[data-font-surface="marketing"\] body[\s\S]*--font:/);
    expect(tokens).toMatch(/html\[data-font-surface="marketing"\] body[\s\S]*--font-body:/);
    expect(read('../../public/theme-bootstrap.js')).toMatch(/dataset\.fontSurface/);
    expect(tokens).toMatch(/google-sans-flex-latin\.woff2/);
    expect(tokens).toMatch(/geist-mono-latin\.woff2/);
    expect(fontSize('google-sans-flex-landing.woff2')).toBeLessThan(
      fontSize('google-sans-flex-latin.woff2'),
    );
    expect(fontSize('geist-mono-landing.woff2')).toBeLessThan(
      fontSize('geist-mono-latin.woff2'),
    );
  });

  it('keeps the skip link inside the authenticated shell', () => {
    const shell = read('../v2/shell/Shell.jsx');
    expect(shell).toMatch(/className="skip-link"/);
    expect(shell).toMatch(/id="v2-main-content"/);
  });

  it('keeps KaTeX CSS with the authenticated shell rather than the entry stylesheet', () => {
    const index = read('../styles/index.css');
    const shell = read('../v2/shell/Shell.jsx');
    const renderer = read('../components/KatexRenderer.jsx');

    expect(index).not.toMatch(/katex\/dist\/katex\.min\.css/);
    expect(shell).toMatch(/import "katex\/dist\/katex\.min\.css"/);
    expect(renderer).not.toMatch(/katex\/dist\/katex\.min\.css/);
  });
});
