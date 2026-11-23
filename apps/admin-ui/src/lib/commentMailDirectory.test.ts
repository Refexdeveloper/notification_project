import { describe, expect, it } from 'vitest';
import { cleanCommentEmail, DEFAULT_COMMENT_MAIL_DIRECTORY, previewCommentMail } from './commentMailDirectory';

describe('comment mail preview', () => {
  it('uses the SAP module list and the shared SAP Cc list', () => {
    const preview = previewCommentMail(DEFAULT_COMMENT_MAIL_DIRECTORY, {
      entity: 'extrovis',
      sap: true,
      module: 'MM',
      role: 'employee',
    });
    expect(preview.to).toEqual([
      'chinmayee.maharana@nttdata.com',
      'Prasad.mandula@bs.nttdata.com',
    ]);
    expect(preview.cc).toEqual([
      'Sarwar.Syed@nttdata.com',
      'Chandana.Metikala@nttdata.com',
      'kishore.yepuri@extrovis.com',
      'Vishnu.Vishwanadh@refexls.com',
      'Naveen.Gudla@refexls.com',
    ]);
    expect(cleanCommentEmail('Prasad.mandula@bs.nttdata.com')).toBe('Prasad.mandula@bs.nttdata.com');
    expect(cleanCommentEmail('Prasad.mandula@nttdata.com')).toBe('Prasad.mandula@bs.nttdata.com');
    expect(cleanCommentEmail('Tanuja.Villa@bs.nttdata.com')).toBe('Tanuja.Villa@nttdata.com');
  });

  it('keeps Pharma Pack employee mail on the two agents when SAP is No', () => {
    const preview = previewCommentMail(DEFAULT_COMMENT_MAIL_DIRECTORY, {
      entity: 'pharma',
      sap: false,
      module: 'MM',
      role: 'employee',
    });
    expect(preview.from).toBe('itsupport@extrovis.com');
    expect(preview.to).toEqual(['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
    expect(preview.cc).toEqual(['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
  });
});
