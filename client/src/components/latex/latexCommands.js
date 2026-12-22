/*
  The command catalogue behind the LaTeX editor's autocomplete.

  `template` is a CodeMirror snippet: every `${}` is a field the cursor lands
  in, so Tab walks the arguments instead of dropping the caret after the
  command. `signature` and `description` become the info panel beside the list:
  what the command looks like and what each field is for.
*/

const GREEK_NAMES = new Set(
  'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'.split(
    ' '
  )
);
const TEXT_COMMANDS = new Set(['\\text', '\\textrm', '\\textbf', '\\textit', '\\emph', '\\verb']);
const REFERENCE_COMMANDS = new Set(['\\label', '\\ref', '\\eqref']);
const LAYOUT_COMMANDS = new Set([
  '\\item',
  '\\item[]',
  '\\caption',
  '\\section',
  '\\subsection',
  '\\quad',
  '\\qquad',
  '\\hspace',
  '\\vspace',
  '\\includegraphics',
  '\\centering',
  '\\hline',
  '\\problem',
  '\\answer',
  '\\solution',
]);

/** The quiet right-hand label shown on each autocomplete row. */
export function latexCommandCategory(label = '') {
  const value = String(label);
  if (value.startsWith('\\begin{')) return 'env';
  if (GREEK_NAMES.has(value.replace(/^\\/, ''))) return 'greek';
  if (TEXT_COMMANDS.has(value)) return 'text';
  if (REFERENCE_COMMANDS.has(value)) return 'ref';
  if (LAYOUT_COMMANDS.has(value)) return 'layout';
  return 'math';
}

/** The row label: the command with its argument slots, e.g. `\\frac{}{}`. */
export function latexCommandLabel(command) {
  const label = String(command?.label || '');
  if (label.startsWith('\\begin{')) return label;
  const skeleton = String(command?.template || '')
    .split('\n')[0]
    .replace(/\$\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return skeleton || label;
}

export const LATEX_COMMANDS = [
  // Fractions, roots, accents
  { label: '\\frac', template: '\\frac{${}}{${}}', detail: 'fraction', signature: '\\frac{numerator}{denominator}', description: 'Stacked fraction. First field is the numerator, second is the denominator.' },
  { label: '\\dfrac', template: '\\dfrac{${}}{${}}', detail: 'display fraction', signature: '\\dfrac{numerator}{denominator}', description: 'Full-size fraction, even inline.' },
  { label: '\\tfrac', template: '\\tfrac{${}}{${}}', detail: 'text fraction', signature: '\\tfrac{numerator}{denominator}', description: 'Compact fraction for inline text.' },
  { label: '\\binom', template: '\\binom{${n}}{${k}}', detail: 'binomial', signature: '\\binom{n}{k}', description: 'Binomial coefficient. First field n, second k.' },
  { label: '\\sqrt', template: '\\sqrt{${}}', detail: 'square root', signature: '\\sqrt{radicand}', description: 'Square root of the field. For an nth root use \\sqrt[n]{...}.' },
  { label: '\\sqrt[n]', template: '\\sqrt[${n}]{${}}', detail: 'nth root', signature: '\\sqrt[n]{radicand}', description: 'Nth root. First field is the index, second the radicand.' },
  { label: '\\overline', template: '\\overline{${}}', detail: 'overline', signature: '\\overline{expression}', description: 'Bar over the expression, e.g. a repeating decimal.' },
  { label: '\\underline', template: '\\underline{${}}', detail: 'underline', signature: '\\underline{expression}', description: 'Underline the expression.' },
  { label: '\\hat', template: '\\hat{${}}', detail: 'hat accent', signature: '\\hat{variable}', description: 'Circumflex accent over one symbol.' },
  { label: '\\vec', template: '\\vec{${}}', detail: 'vector', signature: '\\vec{v}', description: 'Arrow accent for a vector.' },
  { label: '\\bar', template: '\\bar{${}}', detail: 'bar accent', signature: '\\bar{variable}', description: 'Short bar accent over one symbol.' },

  // Text and styles
  { label: '\\text', template: '\\text{${}}', detail: 'upright prose', signature: '\\text{words}', description: 'Upright words inside math. Use it for prose; variables stay italic.' },
  { label: '\\textrm', template: '\\textrm{${}}', detail: 'roman text', signature: '\\textrm{words}', description: 'Roman text, upright.' },
  { label: '\\textbf', template: '\\textbf{${}}', detail: 'bold text', signature: '\\textbf{words}', description: 'Bold text.' },
  { label: '\\textit', template: '\\textit{${}}', detail: 'italic text', signature: '\\textit{words}', description: 'Italic text.' },
  { label: '\\emph', template: '\\emph{${}}', detail: 'emphasis', signature: '\\emph{words}', description: 'Emphasised text.' },
  { label: '\\verb', template: '\\verb|${}|', detail: 'verbatim', signature: '\\verb|text|', description: 'Types text exactly as written, without maths or command interpretation.' },
  { label: '\\mathrm', template: '\\mathrm{${}}', detail: 'roman math', signature: '\\mathrm{expression}', description: 'Upright math, e.g. a named operator.' },
  { label: '\\mathbf', template: '\\mathbf{${}}', detail: 'bold math', signature: '\\mathbf{expression}', description: 'Bold math, often a vector or matrix.' },
  { label: '\\mathit', template: '\\mathit{${}}', detail: 'italic math', signature: '\\mathit{expression}', description: 'Italic math.' },
  { label: '\\mathbb', template: '\\mathbb{${}}', detail: 'blackboard bold', signature: '\\mathbb{R}', description: 'Blackboard-bold set, e.g. R, Z, N, Q, C.' },
  { label: '\\mathcal', template: '\\mathcal{${}}', detail: 'calligraphic', signature: '\\mathcal{F}', description: 'Calligraphic letter, common for families of sets.' },
  { label: '\\operatorname', template: '\\operatorname{${}}', detail: 'operator name', signature: '\\operatorname{name}', description: 'Upright multi-letter operator name with correct spacing.' },

  // Operators and relations
  { label: '\\sum', template: '\\sum_{${}}^{${}}', detail: 'summation', signature: '\\sum_{lower}^{upper}', description: 'Summation with limits. Put the summand after the operator.' },
  { label: '\\prod', template: '\\prod_{${}}^{${}}', detail: 'product', signature: '\\prod_{lower}^{upper}', description: 'Product with limits.' },
  { label: '\\int', template: '\\int_{${}}^{${}}', detail: 'integral', signature: '\\int_{lower}^{upper}', description: 'Integral with limits. Put the integrand after the operator.' },
  { label: '\\iint', template: '\\iint', detail: 'double integral', signature: '\\iint', description: 'Double integral.' },
  { label: '\\oint', template: '\\oint', detail: 'contour integral', signature: '\\oint', description: 'Contour integral.' },
  { label: '\\lim', template: '\\lim_{${x \\to a}}', detail: 'limit', signature: '\\lim_{x \\to a}', description: 'Limit. The field under lim is the approach, e.g. x \\to 0.' },
  { label: '\\log', template: '\\log', detail: 'logarithm', signature: '\\log', description: 'Logarithm operator.' },
  { label: '\\ln', template: '\\ln', detail: 'natural log', signature: '\\ln', description: 'Natural logarithm.' },
  { label: '\\sin', template: '\\sin', detail: 'sine', signature: '\\sin', description: 'Sine operator.' },
  { label: '\\cos', template: '\\cos', detail: 'cosine', signature: '\\cos', description: 'Cosine operator.' },
  { label: '\\tan', template: '\\tan', detail: 'tangent', signature: '\\tan', description: 'Tangent operator.' },
  { label: '\\cot', template: '\\cot', detail: 'cotangent', signature: '\\cot', description: 'Cotangent operator.' },
  { label: '\\sec', template: '\\sec', detail: 'secant', signature: '\\sec', description: 'Secant operator.' },
  { label: '\\csc', template: '\\csc', detail: 'cosecant', signature: '\\csc', description: 'Cosecant operator.' },
  { label: '\\arcsin', template: '\\arcsin', detail: 'arcsine', signature: '\\arcsin', description: 'Inverse sine.' },
  { label: '\\arccos', template: '\\arccos', detail: 'arccosine', signature: '\\arccos', description: 'Inverse cosine.' },
  { label: '\\arctan', template: '\\arctan', detail: 'arctangent', signature: '\\arctan', description: 'Inverse tangent.' },
  { label: '\\cdot', template: '\\cdot', detail: 'dot product', signature: '\\cdot', description: 'Centred multiplication dot.' },
  { label: '\\times', template: '\\times', detail: 'times', signature: '\\times', description: 'Multiplication cross.' },
  { label: '\\div', template: '\\div', detail: 'division', signature: '\\div', description: 'Division sign.' },
  { label: '\\pm', template: '\\pm', detail: 'plus-minus', signature: '\\pm', description: 'Plus-or-minus sign.' },
  { label: '\\mp', template: '\\mp', detail: 'minus-plus', signature: '\\mp', description: 'Minus-or-plus sign.' },
  { label: '\\le', template: '\\le', detail: 'less or equal', signature: '\\le', description: 'Less than or equal.' },
  { label: '\\ge', template: '\\ge', detail: 'greater or equal', signature: '\\ge', description: 'Greater than or equal.' },
  { label: '\\ne', template: '\\ne', detail: 'not equal', signature: '\\ne', description: 'Not equal.' },
  { label: '\\approx', template: '\\approx', detail: 'approximately', signature: '\\approx', description: 'Approximately equal.' },
  { label: '\\equiv', template: '\\equiv', detail: 'congruent', signature: '\\equiv', description: 'Identical or congruent modulo.' },
  { label: '\\sim', template: '\\sim', detail: 'similar', signature: '\\sim', description: 'Similar or distributed as.' },
  { label: '\\propto', template: '\\propto', detail: 'proportional', signature: '\\propto', description: 'Proportional to.' },
  { label: '\\pmod', template: '\\pmod{${}}', detail: 'modulus', signature: '\\pmod{n}', description: 'Parenthesised modulus, e.g. a \\equiv b \\pmod{n}.' },
  { label: '\\bmod', template: '\\bmod', detail: 'binary modulus', signature: '\\bmod', description: 'Bare modulus operator, as in a \\bmod n.' },

  // Sets, logic, arrows
  { label: '\\in', template: '\\in', detail: 'element of', signature: '\\in', description: 'Element of a set.' },
  { label: '\\notin', template: '\\notin', detail: 'not element of', signature: '\\notin', description: 'Not an element of a set.' },
  { label: '\\subset', template: '\\subset', detail: 'subset', signature: '\\subset', description: 'Proper subset.' },
  { label: '\\subseteq', template: '\\subseteq', detail: 'subset or equal', signature: '\\subseteq', description: 'Subset or equal.' },
  { label: '\\supset', template: '\\supset', detail: 'superset', signature: '\\supset', description: 'Proper superset.' },
  { label: '\\supseteq', template: '\\supseteq', detail: 'superset or equal', signature: '\\supseteq', description: 'Superset or equal.' },
  { label: '\\cup', template: '\\cup', detail: 'union', signature: '\\cup', description: 'Set union.' },
  { label: '\\cap', template: '\\cap', detail: 'intersection', signature: '\\cap', description: 'Set intersection.' },
  { label: '\\setminus', template: '\\setminus', detail: 'set difference', signature: '\\setminus', description: 'Set difference.' },
  { label: '\\emptyset', template: '\\emptyset', detail: 'empty set', signature: '\\emptyset', description: 'Empty set.' },
  { label: '\\varnothing', template: '\\varnothing', detail: 'empty set', signature: '\\varnothing', description: 'Alternative empty-set symbol.' },
  { label: '\\forall', template: '\\forall', detail: 'for all', signature: '\\forall', description: 'Universal quantifier.' },
  { label: '\\exists', template: '\\exists', detail: 'there exists', signature: '\\exists', description: 'Existential quantifier.' },
  { label: '\\infty', template: '\\infty', detail: 'infinity', signature: '\\infty', description: 'Infinity symbol.' },
  { label: '\\partial', template: '\\partial', detail: 'partial', signature: '\\partial', description: 'Partial derivative symbol.' },
  { label: '\\nabla', template: '\\nabla', detail: 'nabla', signature: '\\nabla', description: 'Gradient operator.' },
  { label: '\\angle', template: '\\angle', detail: 'angle', signature: '\\angle', description: 'Angle symbol.' },
  { label: '\\triangle', template: '\\triangle', detail: 'triangle', signature: '\\triangle', description: 'Triangle symbol.' },
  { label: '\\perp', template: '\\perp', detail: 'perpendicular', signature: '\\perp', description: 'Perpendicular.' },
  { label: '\\parallel', template: '\\parallel', detail: 'parallel', signature: '\\parallel', description: 'Parallel.' },
  { label: '\\cong', template: '\\cong', detail: 'congruent', signature: '\\cong', description: 'Congruent figures.' },
  { label: '\\mid', template: '\\mid', detail: 'divides', signature: '\\mid', description: 'Divides relation, e.g. p \\mid n.' },
  { label: '\\to', template: '\\to', detail: 'arrow', signature: '\\to', description: 'Right arrow, often tends to.' },
  { label: '\\rightarrow', template: '\\rightarrow', detail: 'arrow', signature: '\\rightarrow', description: 'Long right arrow.' },
  { label: '\\leftarrow', template: '\\leftarrow', detail: 'arrow', signature: '\\leftarrow', description: 'Left arrow.' },
  { label: '\\Rightarrow', template: '\\Rightarrow', detail: 'implies', signature: '\\Rightarrow', description: 'Implies.' },
  { label: '\\Leftarrow', template: '\\Leftarrow', detail: 'implied by', signature: '\\Leftarrow', description: 'Implied by.' },
  { label: '\\Leftrightarrow', template: '\\Leftrightarrow', detail: 'iff', signature: '\\Leftrightarrow', description: 'If and only if.' },
  { label: '\\mapsto', template: '\\mapsto', detail: 'maps to', signature: '\\mapsto', description: 'Maps to.' },
  { label: '\\uparrow', template: '\\uparrow', detail: 'up arrow', signature: '\\uparrow', description: 'Up arrow.' },
  { label: '\\downarrow', template: '\\downarrow', detail: 'down arrow', signature: '\\downarrow', description: 'Down arrow.' },

  // Delimiters
  { label: '\\left(', template: '\\left( ${} \\right)', detail: 'scaled parentheses', signature: '\\left( expression \\right)', description: 'Parentheses that grow with the expression. The field goes between them.' },
  { label: '\\left[', template: '\\left[ ${} \\right]', detail: 'scaled brackets', signature: '\\left[ expression \\right]', description: 'Square brackets that grow with the expression.' },
  { label: '\\left\\{', template: '\\left\\{ ${} \\right\\}', detail: 'scaled braces', signature: '\\left\\{ expression \\right\\}', description: 'Braces that grow with the expression.' },
  { label: '\\langle', template: '\\langle', detail: 'angle bracket', signature: '\\langle', description: 'Left angle bracket.' },
  { label: '\\rangle', template: '\\rangle', detail: 'angle bracket', signature: '\\rangle', description: 'Right angle bracket.' },
  { label: '\\lfloor', template: '\\lfloor', detail: 'floor', signature: '\\lfloor', description: 'Left floor bracket.' },
  { label: '\\rfloor', template: '\\rfloor', detail: 'floor', signature: '\\rfloor', description: 'Right floor bracket.' },
  { label: '\\lceil', template: '\\lceil', detail: 'ceiling', signature: '\\lceil', description: 'Left ceiling bracket.' },
  { label: '\\rceil', template: '\\rceil', detail: 'ceiling', signature: '\\rceil', description: 'Right ceiling bracket.' },

  // Structures and document commands
  { label: '\\item', template: '\\item ${}', detail: 'list item', signature: '\\item text', description: 'Starts a list item.' },
  { label: '\\item[]', template: '\\item[${}] ${}', detail: 'labelled item', signature: '\\item[label] text', description: 'List item with an optional label in brackets.' },
  { label: '\\begin{cases}', template: '\\begin{cases}\n  ${}\n\\end{cases}', detail: 'cases', signature: '\\begin{cases} ... \\end{cases}', description: 'Cases environment. Add \\\\ between rows.' },
  { label: '\\begin{align*}', template: '\\begin{align*}\n  ${} &= ${} \\\\\n  ${} &= ${}\n\\end{align*}', detail: 'aligned equations', signature: '\\begin{align*} ... \\end{align*}', description: 'Aligned equations; & marks the alignment point and \\\\ ends a row.' },
  { label: '\\begin{pmatrix}', template: '\\begin{pmatrix}\n  ${} & ${} \\\\\n  ${} & ${}\n\\end{pmatrix}', detail: 'matrix', signature: '\\begin{pmatrix} ... \\end{pmatrix}', description: 'Matrix in parentheses; & separates columns and \\\\ separates rows.' },
  { label: '\\begin{bmatrix}', template: '\\begin{bmatrix}\n  ${} & ${} \\\\\n  ${} & ${}\n\\end{bmatrix}', detail: 'matrix', signature: '\\begin{bmatrix} ... \\end{bmatrix}', description: 'Matrix in square brackets; & separates columns and \\\\ separates rows.' },
  { label: '\\label', template: '\\label{${}}', detail: 'label', signature: '\\label{name}', description: 'Names an equation or problem for \\ref.' },
  { label: '\\ref', template: '\\ref{${}}', detail: 'reference', signature: '\\ref{name}', description: 'References a label.' },
  { label: '\\eqref', template: '\\eqref{${}}', detail: 'equation reference', signature: '\\eqref{name}', description: 'References a labelled equation with parentheses.' },
  { label: '\\includegraphics', template: '\\includegraphics{${}}', detail: 'image', signature: '\\includegraphics{file}', description: 'Places an image. Add [width=...] before the brace to size it.' },
  { label: '\\caption', template: '\\caption{${}}', detail: 'caption', signature: '\\caption{text}', description: 'Caption for a figure or table.' },
  { label: '\\centering', template: '\\centering', detail: 'centre content', signature: '\\centering', description: 'Centres the content that follows in the current environment.' },
  { label: '\\hline', template: '\\hline', detail: 'table rule', signature: '\\hline', description: 'Draws a horizontal rule across a table row.' },
  { label: '\\section', template: '\\section{${}}', detail: 'section', signature: '\\section{title}', description: 'Section heading.' },
  { label: '\\subsection', template: '\\subsection{${}}', detail: 'subsection', signature: '\\subsection{title}', description: 'Subsection heading.' },
  { label: '\\quad', template: '\\quad', detail: 'spacing', signature: '\\quad', description: 'One em of horizontal space.' },
  { label: '\\qquad', template: '\\qquad', detail: 'spacing', signature: '\\qquad', description: 'Two ems of horizontal space.' },
  { label: '\\hspace', template: '\\hspace{${}}', detail: 'horizontal space', signature: '\\hspace{length}', description: 'Horizontal space, e.g. 1cm or 0.5em.' },
  { label: '\\vspace', template: '\\vspace{${}}', detail: 'vertical space', signature: '\\vspace{length}', description: 'Vertical space, e.g. 1cm.' },
  { label: '\\boxed', template: '\\boxed{${}}', detail: 'boxed answer', signature: '\\boxed{expression}', description: 'Draws a box around the expression, common for final answers.' },
  { label: '\\problem', template: '\\problem{${}}', detail: 'problem bank', signature: '\\problem{ID}', description: 'Typesets one problem from this workspace at compile time. Pick its code; click the inserted token later to change it.' },
  { label: '\\answer', template: '\\answer{${}}', detail: 'problem + answer', signature: '\\answer{ID}', description: 'Typesets the problem, then its official answer in a box. Use this in the Answer Key & Rubrics sheet.' },
  { label: '\\solution', template: '\\solution{${}}', detail: 'problem + solution', signature: '\\solution{ID}', description: 'Typesets the problem, its worked solution and the boxed answer. Use this in the Solutions Manual.' },

  // Greek letters
  { label: '\\alpha', template: '\\alpha', detail: 'Greek letter', signature: '\\alpha', description: 'Lowercase alpha.' },
  { label: '\\beta', template: '\\beta', detail: 'Greek letter', signature: '\\beta', description: 'Lowercase beta.' },
  { label: '\\gamma', template: '\\gamma', detail: 'Greek letter', signature: '\\gamma', description: 'Lowercase gamma.' },
  { label: '\\delta', template: '\\delta', detail: 'Greek letter', signature: '\\delta', description: 'Lowercase delta.' },
  { label: '\\epsilon', template: '\\epsilon', detail: 'Greek letter', signature: '\\epsilon', description: 'Lowercase epsilon.' },
  { label: '\\varepsilon', template: '\\varepsilon', detail: 'Greek letter', signature: '\\varepsilon', description: 'Variant lowercase epsilon.' },
  { label: '\\zeta', template: '\\zeta', detail: 'Greek letter', signature: '\\zeta', description: 'Lowercase zeta.' },
  { label: '\\eta', template: '\\eta', detail: 'Greek letter', signature: '\\eta', description: 'Lowercase eta.' },
  { label: '\\theta', template: '\\theta', detail: 'Greek letter', signature: '\\theta', description: 'Lowercase theta.' },
  { label: '\\vartheta', template: '\\vartheta', detail: 'Greek letter', signature: '\\vartheta', description: 'Variant lowercase theta.' },
  { label: '\\iota', template: '\\iota', detail: 'Greek letter', signature: '\\iota', description: 'Lowercase iota.' },
  { label: '\\kappa', template: '\\kappa', detail: 'Greek letter', signature: '\\kappa', description: 'Lowercase kappa.' },
  { label: '\\lambda', template: '\\lambda', detail: 'Greek letter', signature: '\\lambda', description: 'Lowercase lambda.' },
  { label: '\\mu', template: '\\mu', detail: 'Greek letter', signature: '\\mu', description: 'Lowercase mu.' },
  { label: '\\nu', template: '\\nu', detail: 'Greek letter', signature: '\\nu', description: 'Lowercase nu.' },
  { label: '\\xi', template: '\\xi', detail: 'Greek letter', signature: '\\xi', description: 'Lowercase xi.' },
  { label: '\\pi', template: '\\pi', detail: 'Greek letter', signature: '\\pi', description: 'Lowercase pi.' },
  { label: '\\varpi', template: '\\varpi', detail: 'Greek letter', signature: '\\varpi', description: 'Variant lowercase pi.' },
  { label: '\\rho', template: '\\rho', detail: 'Greek letter', signature: '\\rho', description: 'Lowercase rho.' },
  { label: '\\varrho', template: '\\varrho', detail: 'Greek letter', signature: '\\varrho', description: 'Variant lowercase rho.' },
  { label: '\\sigma', template: '\\sigma', detail: 'Greek letter', signature: '\\sigma', description: 'Lowercase sigma.' },
  { label: '\\varsigma', template: '\\varsigma', detail: 'Greek letter', signature: '\\varsigma', description: 'Variant lowercase sigma.' },
  { label: '\\tau', template: '\\tau', detail: 'Greek letter', signature: '\\tau', description: 'Lowercase tau.' },
  { label: '\\upsilon', template: '\\upsilon', detail: 'Greek letter', signature: '\\upsilon', description: 'Lowercase upsilon.' },
  { label: '\\phi', template: '\\phi', detail: 'Greek letter', signature: '\\phi', description: 'Lowercase phi.' },
  { label: '\\varphi', template: '\\varphi', detail: 'Greek letter', signature: '\\varphi', description: 'Variant lowercase phi.' },
  { label: '\\chi', template: '\\chi', detail: 'Greek letter', signature: '\\chi', description: 'Lowercase chi.' },
  { label: '\\psi', template: '\\psi', detail: 'Greek letter', signature: '\\psi', description: 'Lowercase psi.' },
  { label: '\\omega', template: '\\omega', detail: 'Greek letter', signature: '\\omega', description: 'Lowercase omega.' },
  { label: '\\Gamma', template: '\\Gamma', detail: 'Greek letter', signature: '\\Gamma', description: 'Uppercase Gamma.' },
  { label: '\\Delta', template: '\\Delta', detail: 'Greek letter', signature: '\\Delta', description: 'Uppercase Delta.' },
  { label: '\\Theta', template: '\\Theta', detail: 'Greek letter', signature: '\\Theta', description: 'Uppercase Theta.' },
  { label: '\\Lambda', template: '\\Lambda', detail: 'Greek letter', signature: '\\Lambda', description: 'Uppercase Lambda.' },
  { label: '\\Xi', template: '\\Xi', detail: 'Greek letter', signature: '\\Xi', description: 'Uppercase Xi.' },
  { label: '\\Pi', template: '\\Pi', detail: 'Greek letter', signature: '\\Pi', description: 'Uppercase Pi.' },
  { label: '\\Sigma', template: '\\Sigma', detail: 'Greek letter', signature: '\\Sigma', description: 'Uppercase Sigma.' },
  { label: '\\Upsilon', template: '\\Upsilon', detail: 'Greek letter', signature: '\\Upsilon', description: 'Uppercase Upsilon.' },
  { label: '\\Phi', template: '\\Phi', detail: 'Greek letter', signature: '\\Phi', description: 'Uppercase Phi.' },
  { label: '\\Psi', template: '\\Psi', detail: 'Greek letter', signature: '\\Psi', description: 'Uppercase Psi.' },
  { label: '\\Omega', template: '\\Omega', detail: 'Greek letter', signature: '\\Omega', description: 'Uppercase Omega.' },
];
