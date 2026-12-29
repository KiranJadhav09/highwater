#!/bin/bash
# Deploy to the current cluster, then update it while asking it for answers. Fails if any are lost.
set -euo pipefail
cd "$(dirname "$0")"
kubectl apply -f highwater.yaml
kubectl rollout status deployment/highwater --timeout=120s
kubectl delete pod asker --ignore-not-found --wait
kubectl run asker --image=highwater:local --image-pull-policy=IfNotPresent --restart=Never --command -- \
  node -e '
    let ok = 0, lost = 0, end = Date.now() + 30000;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      while (Date.now() < end) {
        try { (await fetch("http://highwater/api/health", { headers: { connection: "close" } })).ok ? ok++ : lost++; }
        catch { lost++; }
        await wait(20);
      }
      console.log(`${ok} answered, ${lost} lost`);
      process.exit(lost || ok < 100 ? 1 : 0);
    })();'
kubectl wait pod/asker --for=condition=Ready --timeout=60s
kubectl rollout restart deployment/highwater
kubectl rollout status deployment/highwater --timeout=120s
kubectl wait pod/asker --for=jsonpath='{.status.phase}'=Succeeded --timeout=60s || { kubectl logs asker; exit 1; }
kubectl logs asker
