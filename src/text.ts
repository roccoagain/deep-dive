// Text as the page shows it, for the game and the wiki.
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// Numbers in gold, effects in green, like a rulebook.
export const mark = (t: string) =>
  esc(t)
    .replace(/(\d[\d.,]*%(?: damage)?|\d[\d.]* s\b)/g, '<em class="d">$1</em>')
    .replace(
      /\b(slows?|stuns?|frozen|untouchable|toxin|restores a little health|crystal|pierces?|goes through every enemy|whirlpool|gas|stunning|charges?|hatch(?:es)?|latches on|tears? free|untouchable|trampling|solid rock|opens(?: it| what it hits)?|1 s off every cooldown|crescent|dash again|vanish|the slam|collapse it early|shatters?|molts|molted|takes the blow|cracks|hooks|drags|executes?|refreshes cull|bonus share|win back|shield|leak gas|slam it|run 35% faster|less damage|echo|shocks|alight|panic|burning|catches|goes out|jumps?|jumping)\b/gi,
      '<em class="k">$1</em>',
    );
