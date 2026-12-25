"use client";
import React, { useEffect, useRef } from "react";
import {
  X,
  MessageCircle,
  Lock,
} from "lucide-react";
import { experiences } from "../../lib/catalog.mjs";
import { browserDemo } from "../../lib/presentation.mjs";
export const expName = (id) => experiences.find((e) => e.id === id)?.name;
export const human = (s) =>
  s
    ?.toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (s) => s.toUpperCase());
export const date = (n) =>
  new Date(n).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const fmtTime = (seconds) =>
  `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.floor(Math.max(0, seconds) % 60)).padStart(2, "0")}`;
export function Mark() {
  return (
    <svg viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <circle cx="22" cy="22" r="18" />
      <path d="M13 17.5h.1M29 17.5h.1" strokeLinecap="round" strokeWidth="4" />
      <path d="M13.5 25c1.8 5.1 5.5 7.5 8.5 7.5s6.7-2.4 8.5-7.5" strokeLinecap="round" />
    </svg>
  );
}
export function Modal({ title, children, close, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current,
      opener = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? "modal wide" : "modal"}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal-top">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label="Close dialog" onClick={close}>
          <X size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Empty({ icon: Icon = MessageCircle, title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={30} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
export function SignIn() {
  if (browserDemo)
    return (
      <p className="notice">
        Opening your local demo workspace. Reload if it does not appear.
      </p>
    );
  return (
    <div className="notice">
      <Lock size={18} />
      <span>Sign in to use your private demo workspace.</span>
      <a
        className="primary"
        href="/signin-with-chatgpt?return_to=/"
        target="_top"
      >
        Sign in
      </a>
    </div>
  );
}
export function PageHeading({ eyebrow, title, children }) {
  return (
    <div className="page-heading">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  );
}
