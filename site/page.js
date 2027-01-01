// The code is after the # of the address. Browsers never send that part to any server.
const CODE = /^#([2-9FHKLMRWXY]{4})-?([2-9FHKLMRWXY]{4})(\.missing)?$/i;
const show = (id, isShown) => {
  document.getElementById(id).hidden = !isShown;
};

function draw() {
  const found = CODE.exec(location.hash);
  const isAndroid = /android/i.test(navigator.userAgent);
  const isApple = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isMissing = Boolean(found && found[3]);
  show('invited', Boolean(found));
  show('plain', !found);
  show('after', Boolean(found));
  show('open', Boolean(found) && !isApple);
  show('missing', isMissing);
  show('get', APP_LINK !== '' && !isApple);
  show('install', APP_LINK !== '' && !isApple);
  show('ask', APP_LINK === '' && !isApple);
  show('apple', isApple);
  document.getElementById('get').href = APP_LINK;
  if (!found) return;
  // Said once: by the time they look at this page again, the app may be there.
  if (isMissing) history.replaceState(null, '', location.href.replace(/\.missing$/i, ''));

  const [first, second] = [found[1].toUpperCase(), found[2].toUpperCase()];
  document.getElementById('code').textContent = `${first}-${second}`;
  const target = `enter-code?code=${first}${second}`;
  // Without the app, Chrome comes back here and the page says so. Others only know the second kind.
  const back = `${location.origin}${location.pathname}#${first}-${second}.missing`;
  document.getElementById('open').href = isAndroid
    ? `intent://${target}#Intent;scheme=proxima;package=com.bukkybune.proxima;` +
      `S.browser_fallback_url=${encodeURIComponent(back)};end`
    : `proxima://${target}`;
}

addEventListener('hashchange', draw);
addEventListener('pageshow', (event) => event.persisted && draw());
document.addEventListener('visibilitychange', () => document.hidden || draw());
draw();
