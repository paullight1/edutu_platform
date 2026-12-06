export const archiveExtensions: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/msword': ['.doc'],
  'text/plain': ['.txt'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
};

// Used to present compatible archive choices. The provider validates the actual upload.
export function providerFileTypes(question?: string) {
  if (!question?.startsWith('Choose a file on the provider’s website for ')) return null;
  const hint = question.split(' Accepted file types: ')[1];
  const allowed = hint?.replace(/\.$/, '').split(',').map(type => type.trim().toLowerCase());
  return Object.keys(archiveExtensions).filter(mime => !allowed || allowed.some(type =>
    type === mime || type === '*/*' || type === mime.split('/')[0] + '/*' || archiveExtensions[mime].includes(type)));
}

export function applicationFilePurpose(question: string) {
  if (/\b(cv|r[eé]sum[eé]|curriculum vitae)\b/i.test(question)) return 'cv';
  if (/transcript|academic record|statement of results/i.test(question)) return 'transcript';
  if (/reference|recommendation|referee/i.test(question)) return 'reference';
  if (/statement of purpose|personal statement|motivation letter|\bsop\b/i.test(question)) return 'statement';
  if (/photo|headshot|portrait/i.test(question)) return 'photo';
  if (/certificate|diploma/i.test(question)) return 'certificate';
  if (/letter/i.test(question)) return 'letter';
  return 'other';
}
