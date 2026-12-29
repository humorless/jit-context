---
mode: deny-once
triggers:
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/README.md"]
---
# Before writing a README (this edit was held back once so you see this first; retry it after reading)

For a small fix, apply only what is relevant. Keep an existing README's order unless asked to restructure it.

Order for a new README; skip what the project does not need:

1. What it is: one paragraph with what it does, how, and what the reader gains, in words they would search for. Add a small Mermaid diagram if the mechanism is hard to picture.
2. Rationale: the problem, the usual alternatives and the price of each, the design choices that follow, and when to use something else.
3. One real example, before Install.
4. Install, with requirements, then a quick start that ends in a visible result and says how to undo it.
5. Usage, then how to see whether it worked and what failure looks like.
6. Limits, including security.
7. Related work: credit prior art, and say what differs without claiming novelty.
8. Development, License.

While writing:

- Back claims with a number or a link, and state the limits of the evidence.
- Write in the first person for the author's own work, not "the author".
- Never invent the author's motives, history or prior art. Ask, or leave the section out.

Before finishing:

- Cut with 80/20: say each thing once; move contributor details to Development and long results to a linked file.
- Read the headings alone: no two alike, and each tells the reader what the section is for.
- Run the install and quick start steps as a new user would, or say that you did not.
