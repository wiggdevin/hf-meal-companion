// A separate question about a report can accompany a change. A report must
// never be the reason to alter exercise, medication, or nutrition.
export function basedOnFinding(question:string) {
  const subject=/\b(?:apoe|dna|gene(?:s|tic\w*)?|genotype|findings?|reports?|results?|traits?|variants?|alleles?)\b/i;
  const link=/\b(?:given|because|based|due to|using|considering|according|per|suggests?|shows?|says?|means|indicates?|recommends?|risk|disputed|conflicting|despite|override)\b/i;
  return question.split(/[?!.;\n]/).some(part=>subject.test(part)&&link.test(part));
}
