#!/usr/bin/env bash
# The shipped-surface browser suite, as the pre-merge check runs it.
#
# Specs tagged @own-storage start their own synthetic object store on a fixed
# loopback port and refuse any other endpoint, so the API they talk to has to
# be started pointed at that port. They run in their own passes after the rest.
# Every pass runs even when an earlier one fails; any failure fails the suite.
set -u
cd "$(dirname "$0")/.."

status=0
npm exec --no -- playwright test --grep-invert '@full-surface|@own-storage' || status=1
S3_ENDPOINT=http://127.0.0.1:19009 npm exec --no -- playwright test --grep @own-storage e2e/clinic-workflow-actions.spec.ts || status=1
S3_ENDPOINT=http://127.0.0.1:19010 npm exec --no -- playwright test --grep @own-storage e2e/document-delivery.spec.ts || status=1
exit "$status"
