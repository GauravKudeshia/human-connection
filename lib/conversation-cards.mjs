// Original, fixed options only. No voice, free text, profile data or inferred emotion.
export const paceOptions = [
  { label: "Just listen", host: "Let them finish. Leave a little silence before responding.",
    sample: "“I’d like to tell you about my day. Can you just listen for a bit?”" },
  { label: "Ask me more", host: "Pick up on one detail they mentioned. Ask what happened next.",
    sample: "“I have a story, but I’m not sure where to start. Ask me about the best part.”" },
  { label: "Switch topics", host: "Leave the last subject there. Offer something light, like a favorite snack or song.",
    sample: "“Let’s change gears. What song always puts you in a good mood?”" },
];

const banter = [
  { prompt: "You get a soundtrack for life. Which one?",
    choices: ["Entrance music", "A grocery store narrator"],
    follow: "What would everyone hear the next time you bought bananas?" },
  { prompt: "Who would you hire to run a tiny café?",
    choices: ["A penguin in a bow tie", "A talking toaster"],
    follow: "What’s the first complaint a customer would leave?" },
  { prompt: "One ordinary job gets an Olympic medal. Which event wins?",
    choices: ["Folding a fitted sheet", "Carrying every bag in one trip"],
    follow: "Give us your best sports commentary for the final ten seconds." },
];
const places = [
  { prompt: "It’s very quiet. There are little ladders. You can take a whole world home for free.",
    choices: ["A library", "A planetarium"], correct: 0,
    follow: "Which fictional world would you take home for a weekend?" },
  { prompt: "There are stars on the ceiling, seats that lean back and a sky that never rains.",
    choices: ["An outdoor cinema", "A planetarium"], correct: 1,
    follow: "If you could name a constellation, what would it look like?" },
  { prompt: "It smells like cinnamon. People start work before sunrise. The windows fog up.",
    choices: ["A bakery", "A flower shop"], correct: 0,
    follow: "What’s worth waking up early for?" },
];

export function pickRounds(activityId) {
  if (activityId === "laugh-banter") return banter;
  if (activityId === "distract-games") return places;
  return null;
}

export function cardFeedback(card, choice) {
  if (card.correct === undefined) return card.follow;
  return (card.correct === choice ? "You got it! " : "Our guess was " + card.choices[card.correct].toLowerCase() + ". ") + card.follow;
}
