"""Independent read-only canonical/widget verification of synthetic QA output."""
import json
import sys
from pathlib import Path
from pypdf import PdfReader

outputs = sorted(Path(sys.argv[1]).glob('*-synthetic.pdf'))
assert {pdf.name for pdf in outputs} == {'uhn-cardiology-synthetic.pdf', 'uhn-id-synthetic.pdf', 'wch-gim-synthetic.pdf'}, 'Expected all three synthetic qualification outputs'
for pdf in outputs:
    expected = json.loads(pdf.with_name(pdf.name.replace('-synthetic.pdf', '-expected.json')).read_text())
    reader = PdfReader(pdf)
    fields = reader.get_fields() or {}
    assert set(fields) == set(expected), pdf.name
    seen = set()
    for page in reader.pages:
        for ref in page.get('/Annots', []):
            widget = ref.get_object()
            if widget.get('/Subtype') != '/Widget':
                continue
            canonical = widget
            while '/Parent' in canonical:
                canonical = canonical['/Parent'].get_object()
            name = str(canonical.get('/T'))
            assert name in expected, (pdf.name, name)
            assert ref in canonical.get('/Kids', []) or widget is canonical
            value = widget.get('/V', canonical.get('/V', ''))
            want = expected[name]
            if canonical.get('/FT') == '/Btn':
                assert (str(value) != '/Off') == (want == 'true'), name
                assert str(fields[name].get('/V')) == str(value), name
                assert str(widget.get('/AS')) == str(value), name
            else:
                assert str(value) == want == str(fields[name].get('/V')), name
            appearance = widget['/AP']['/N'].get_object()
            if hasattr(appearance, 'get_data'):
                assert appearance.get_data(), name
            else:
                assert appearance and all(stream.get_object().get_data() for stream in appearance.values()), name
            seen.add(name)
    assert seen == set(expected), (pdf.name, 'missing page widget')
    print(f'{pdf.name}: {len(fields)} canonical fields and page widgets agree; appearances present')
