// Single source of truth for issue categories and types.
// Used by: the LLM prompt + JSON schema (background), highlight colours (content), filters (sidebar).
// Loaded as a classic script in every context, so it only assigns to globalThis.

globalThis.CR_TAXONOMY = {
  categories: {
    fallacy: {
      label: 'Logical fallacy',
      color: '#d9480f',
      bg: 'rgba(255, 146, 43, 0.30)'
    },
    manipulation: {
      label: 'Manipulation',
      color: '#c2255c',
      bg: 'rgba(240, 101, 149, 0.28)'
    },
    evidence: {
      label: 'Weak evidence',
      color: '#1864ab',
      bg: 'rgba(77, 171, 247, 0.28)'
    },
    framing: {
      label: 'Framing / omission',
      color: '#5f3dc4',
      bg: 'rgba(151, 117, 250, 0.26)'
    },
    signal: {
      label: 'Signal (quick check)',
      color: '#5c6b73',
      bg: 'rgba(134, 142, 150, 0.22)'
    }
  },

  // id -> { cat, label, def }  (def is what the model sees)
  types: {
    // --- Logical fallacies ---
    ad_hominem: { cat: 'fallacy', label: 'Ad hominem', def: 'attacks the person or their motives instead of their argument' },
    straw_man: { cat: 'fallacy', label: 'Straw man', def: 'misrepresents an opposing view to make it easier to attack' },
    false_dilemma: { cat: 'fallacy', label: 'False dilemma', def: 'presents only two options when more exist' },
    slippery_slope: { cat: 'fallacy', label: 'Slippery slope', def: 'claims a small step will inevitably lead to an extreme outcome without showing the chain' },
    hasty_generalization: { cat: 'fallacy', label: 'Hasty generalization', def: 'draws a broad conclusion from too few or unrepresentative cases' },
    false_cause: { cat: 'fallacy', label: 'False cause', def: 'assumes that because B followed A, A caused B (post hoc)' },
    correlation_causation: { cat: 'fallacy', label: 'Correlation ≠ causation', def: 'treats a correlation as proof of cause' },
    appeal_to_authority: { cat: 'fallacy', label: 'Appeal to authority', def: 'relies on an authority outside their expertise, or on authority instead of evidence' },
    circular_reasoning: { cat: 'fallacy', label: 'Circular reasoning', def: 'the conclusion is assumed in the premise' },
    red_herring: { cat: 'fallacy', label: 'Red herring', def: 'introduces an irrelevant point to distract from the issue' },
    whataboutism: { cat: 'fallacy', label: 'Whataboutism', def: 'deflects criticism by pointing to someone else’s wrongdoing' },
    appeal_to_ignorance: { cat: 'fallacy', label: 'Appeal to ignorance', def: 'claims something is true because it has not been proven false (or vice versa)' },
    moving_goalposts: { cat: 'fallacy', label: 'Moving the goalposts', def: 'changes the standard of proof after it has been met' },
    equivocation: { cat: 'fallacy', label: 'Equivocation', def: 'uses a word in two different senses to make the argument work' },
    appeal_to_nature: { cat: 'fallacy', label: 'Appeal to nature', def: 'argues something is good because it is natural, or bad because it is not' },

    // --- Manipulation / propaganda techniques (inspired by SemEval persuasion taxonomies) ---
    loaded_language: { cat: 'manipulation', label: 'Loaded language', def: 'emotionally charged words used to sway rather than inform' },
    name_calling: { cat: 'manipulation', label: 'Name calling / labelling', def: 'attaches a negative or positive label instead of describing' },
    fear_appeal: { cat: 'manipulation', label: 'Appeal to fear', def: 'uses fear or threat to push a conclusion' },
    bandwagon: { cat: 'manipulation', label: 'Bandwagon', def: 'claims something is right because many people believe or do it' },
    exaggeration: { cat: 'manipulation', label: 'Exaggeration / minimisation', def: 'overstates or downplays something beyond what the facts support' },
    flag_waving: { cat: 'manipulation', label: 'Flag waving', def: 'appeals to group identity or patriotism instead of argument' },
    us_vs_them: { cat: 'manipulation', label: 'Us vs. them', def: 'splits people into an in-group and a hostile out-group' },
    false_urgency: { cat: 'manipulation', label: 'False urgency', def: 'pressures the reader to act or decide immediately' },
    thought_terminating_cliche: { cat: 'manipulation', label: 'Thought-terminating cliché', def: 'a stock phrase that shuts down further thinking' },
    casting_doubt: { cat: 'manipulation', label: 'Casting doubt', def: 'questions credibility without giving evidence' },
    guilt_by_association: { cat: 'manipulation', label: 'Guilt by association', def: 'discredits by linking to a disliked person or group' },
    appeal_to_emotion: { cat: 'manipulation', label: 'Appeal to emotion', def: 'substitutes emotional reaction for evidence' },

    // --- Evidence problems ---
    unsourced_claim: { cat: 'evidence', label: 'Unsourced claim', def: 'a factual claim or number given with no source' },
    vague_attribution: { cat: 'evidence', label: 'Vague attribution', def: '“experts say”, “studies show” without naming who or which' },
    cherry_picking: { cat: 'evidence', label: 'Cherry-picking', def: 'selects only the data or examples that support the point' },
    misleading_statistic: { cat: 'evidence', label: 'Misleading statistic', def: 'a number presented without base rate, denominator, or comparison' },
    anecdotal_evidence: { cat: 'evidence', label: 'Anecdote as proof', def: 'uses a single story as if it proves a general claim' },
    unfalsifiable_claim: { cat: 'evidence', label: 'Unfalsifiable claim', def: 'a claim that no evidence could ever contradict' },

    // --- Framing / omission ---
    missing_context: { cat: 'framing', label: 'Missing context', def: 'leaves out context needed to judge the claim fairly' },
    one_sided: { cat: 'framing', label: 'One-sided presentation', def: 'presents only one side of a contested issue as settled' },
    loaded_presupposition: { cat: 'framing', label: 'Loaded presupposition', def: 'a question or sentence that assumes a disputed claim is true' },
    speculation_as_fact: { cat: 'framing', label: 'Speculation as fact', def: 'presents a guess or prediction as established fact' },
    euphemism: { cat: 'framing', label: 'Euphemism', def: 'a softened term that hides what is really meant' },

    // --- Heuristic signals (produced locally, never by the model) ---
    signal_vague_source: { cat: 'signal', label: 'Vague source', def: '', local: true },
    signal_absolute: { cat: 'signal', label: 'Absolute wording', def: '', local: true },
    signal_number_no_source: { cat: 'signal', label: 'Number without source', def: '', local: true },
    signal_obviousness: { cat: 'signal', label: '“Obviously” claim', def: '', local: true },
    signal_urgency: { cat: 'signal', label: 'Urgency wording', def: '', local: true },
    signal_loaded_word: { cat: 'signal', label: 'Charged word', def: '', local: true },
    signal_duplicate_post: { cat: 'signal', label: 'Same text, several accounts', def: '', local: true }
  }
};

// Types the model is allowed to return (everything except local heuristics).
globalThis.CR_MODEL_TYPES = Object.keys(globalThis.CR_TAXONOMY.types)
  .filter((id) => !globalThis.CR_TAXONOMY.types[id].local);
