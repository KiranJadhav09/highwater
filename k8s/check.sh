#!/bin/bash
# Deploy to the current cluster, then update it while asking it for answers. Fails if any are lost.
set -euo pipefail
cd "$(dirname "$0")"
show() {
  kubectl logs asker
  kubectl get events --sort-by=.lastTimestamp \
    -o custom-columns=TIME:.lastTimestamp,REASON:.reason,NAME:.involvedObject.name | tail -20
}
kubectl apply -f highwater.yaml
kubectl rollout status deployment/highwater --timeout=120s
kubectl delete pod asker --ignore-not-found --wait
kubectl run asker --image=highwater:local --image-pull-policy=IfNotPresent --restart=Never --command -- \
  node -e '
    let ok = 0, lost = 0;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      // A new cluster needs a moment before names can be looked up. Count from the first answer on.
      while (!(await fetch("http://highwater/api/health").catch(() => null))?.ok) await wait(200);
      console.log("asking");
      const end = Date.now() + 30000;
      while (Date.now() < end) {
        const t = Date.now();
        try {
          const r = await fetch("http://highwater/api/health", { headers: { connection: "close" } });
          await r.text();
          if (!r.ok) throw new Error(r.status);
          ok++;
        } catch (e) {
          lost++;
          console.log(new Date(t).toISOString(), "lost after", Date.now() - t, "ms:", e.message, e.cause?.code, e.cause?.message);
        }
        await wait(20);
      }
      console.log(`${ok} answered, ${lost} lost`);
      process.exit(lost || ok < 100 ? 1 : 0);
    })();'
kubectl wait pod/asker --for=condition=Ready --timeout=60s
for _ in {1..60}; do kubectl logs asker | grep -q asking && break; sleep 1; done
kubectl logs asker | grep -q asking
kubectl rollout restart deployment/highwater
kubectl rollout status deployment/highwater --timeout=120s
kubectl wait pod/asker --for=jsonpath='{.status.phase}'=Succeeded --timeout=60s || { show; exit 1; }
show
