// The very first start: sign in with GitHub (a PC that's signed in gets everything from the others), or
// skip that; then what you like, unless your account knows already.

import { useState } from "react";
import icon from "../assets/icon.png";
import { store, useStore } from "../core/store";
import { syncer } from "../core/sync";
import { Interests } from "./foryou";
import { Icon } from "./icons";

export function FirstStart() {
  useStore();
  const [skipped, setSkipped] = useState(false);
  const { login, code, error, starting, known, last } = syncer;
  if (login ? last || error : skipped) return <Interests />;
  return (
    <div className="interests first welcome" role="dialog" aria-modal="true" aria-label="Welcome to WallReco">
      {login ? <div className="welcome-wait"><span className="spinner" /><span>Getting your favorites and categories</span></div>
        : known && (
          <div className="welcome-body">
            <img src={icon} alt="" />
            <h1>Welcome to WallReco</h1>
            {code ? <SignInCode /> : <>
              <p>Sign in with GitHub to have the same categories, favorites and Not for me list on all your PCs. They're kept in a secret gist on your own account.</p>
              {error && <p className="welcome-error" role="alert">{error}</p>}
              <div className="row-line">
                <button className="glass-button big prominent" disabled={starting} onClick={() => void syncer.signIn()}>{starting ? <span className="spinner small" /> : <Icon name="user" size={17} />} Sign in with GitHub</button>
                <button className="glass-button big" onClick={() => { syncer.cancel(); setSkipped(true); }}>Skip</button>
              </div>
              <small className="muted">You can also sign in later, in Settings.</small>
            </>}
          </div>
        )}
    </div>
  );
}

/** The code to type on GitHub. */
export function SignInCode() {
  const { code } = syncer;
  if (!code) return null;
  return (
    <div className="sync-code">
      <span>Type this code on GitHub, then allow WallReco</span>
      <strong>{code.code}</strong>
      <div className="row-line">
        <button className="glass-button prominent" onClick={() => { void navigator.clipboard?.writeText(code.code).catch(() => {}); void store.openPage(code.url); }}>Copy and open GitHub</button>
        <button className="glass-button" onClick={() => syncer.cancel()}>Cancel</button>
      </div>
      <small className="muted">This page changes by itself when you're done.</small>
    </div>
  );
}
