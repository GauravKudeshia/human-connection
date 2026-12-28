"use client";
import React, { useState } from "react";
import Image from "next/image";
import { cardFeedback, paceOptions, pickRounds } from "../../lib/conversation-cards.mjs";
import { publicDemoUrl } from "../../lib/public-demo.mjs";

const moods = [
  { id: "laugh", label: "Laugh", activity: "laugh-banter" },
  { id: "hear", label: "Talk" },
  { id: "distract", label: "Play", activity: "distract-games" },
];

export function ConversationSample({ experience }) {
  const [current, setCurrent] = useState(experience || "laugh");
  const [index, setIndex] = useState(0);
  const [pick, choose] = useState(null);
  const mood = moods.find(item => item.id === current) || moods[0];
  const cards = pickRounds(mood.activity);
  const card = cards?.[index];
  const choices = card ? card.choices : paceOptions.map(option => option.label);
  const prompt = card?.prompt || "What would help you start talking?";
  const response = pick === null ? null : card ? cardFeedback(card,pick) : paceOptions[pick].sample;

  function restart(next, number) {
    setCurrent(next);
    setIndex(number);
    choose(null);
  }
  return (
    <section aria-label="Conversation sample" className={"intro-sample intro-" + current}>
      <div className="intro-sample-head">
        <span className="beta-eyebrow">Try a starter</span>
        {!experience && (
          <div className="intro-tabs" role="group" aria-label="Sample conversation styles">
            {moods.map(option => (
              <button type="button" key={option.id} aria-pressed={option.id === current}
                onClick={() => restart(option.id,0)}>{option.label}</button>
            ))}
          </div>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true"><p className="intro-prompt">{prompt}</p></div>
      <div className="intro-buttons" role="group" aria-label={prompt}>
        {choices.map((option,i) => (
          <button type="button" key={i} aria-pressed={pick === i} onClick={()=>choose(i)}>{option}</button>
        ))}
      </div>
      <div role="status">{response && <p className="intro-response">{response}</p>}</div>
      <div className="intro-foot">
        <span>Solo sample · Your choices stay on this page.</span>
        {cards && <button type="button" className="beta-text" onClick={()=>restart(current,(index+1)%cards.length)}>
          Next card <span aria-hidden="true">→</span>
        </button>}
      </div>
    </section>
  );
}

export function CustomerWelcome({ signIn }) {
  return (
    <section className="intro-grid" aria-labelledby="intro-title">
      <div className="intro-copy">
        <p className="beta-eyebrow">One guest · One host</p>
        <h1 id="intro-title">What sounds good<br/><em>right now?</em></h1>
        <p>Share a laugh, talk through your day or play a quick game. You choose the pace.</p>
        <div className="beta-welcome-actions">
          <button className="beta-primary" onClick={()=>location.assign(signIn)}>Sign in or create an account</button>
          <a className="beta-secondary" href={publicDemoUrl}>Try the interactive demo</a>
        </div>
        <p className="beta-small">Invited? Use the email on your invitation. This beta simulates calls and payments. The public demo uses fictional hosts.</p>
        <p className="beta-small"><a href="https://gauravkudeshia.github.io/human-connection/policies/terms.html" target="_blank" rel="noreferrer">Draft Terms of Service</a></p>
      </div>
      <div className="intro-photo">
        <Image src="/moments/laugh.webp" alt="Two people sharing a laugh" width={640} height={640} unoptimized loading="eager"/>
      </div>
      <ConversationSample/>
    </section>
  );
}

export function LivePace({ customer, value, disabled, onChoose }) {
  const selected = paceOptions[value];
  return (
    <section className="intro-sample intro-hear" aria-label="Conversation pace">
      <h3>{customer ? "Set the pace" : "What your guest would like"}</h3>
      {customer && (
        <>
          <p className="beta-small">Your host sees this cue for up to five minutes. Change or clear it anytime.</p>
          <div className="intro-buttons" role="group" aria-label="Listening preferences">
            {paceOptions.map((item,i)=>(
              <button type="button" key={item.label} disabled={disabled} aria-pressed={value===i}
                onClick={()=>onChoose(i)}>{item.label}</button>
            ))}
            <button type="button" disabled={disabled || !selected} onClick={()=>onChoose(null)}>Clear cue</button>
          </div>
        </>
      )}
      <div role="status">
        {selected ? <p className="intro-response"><strong>{selected.label}</strong> · {customer ? "Shared with your host." : selected.host}</p>
          : <p className="beta-small">{customer ? "No cue shared." : "No cue yet. Give your guest time to start."}</p>}
      </div>
    </section>
  );
}

export function PairedPick({ card, turn, disabled, onPick }) {
  const mine = turn?.own;
  const theirs = turn?.other;
  return (
    <div>
      <p className="beta-small">Pick once each. Your choice stays hidden from the other player until both pick. Skip any card together.</p>
      <div className="intro-buttons" role="group" aria-label="Your pick">
        {card.choices.map((choice,i)=>(
          <button type="button" key={i} aria-pressed={mine===i} disabled={disabled || mine!=null}
            onClick={()=>onPick(i)}>{choice}</button>
        ))}
      </div>
      <div role="status" aria-atomic="true">
        {mine!=null && (theirs==null ? <p className="intro-response">You picked {card.choices[mine]}. Waiting for the other player…</p> :
          <p className="intro-response">
            <strong>{mine===theirs ? "Same pick!" : "Different picks!"}</strong>{" "}
            You chose {card.choices[mine]}. They chose {card.choices[theirs]}. {cardFeedback(card,mine)}
          </p>)}
      </div>
    </div>
  );
}
