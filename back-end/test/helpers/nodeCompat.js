// Test-only compatibility for Node 20 (#271). CI and the production image use
// Node 20 (#259), but some tests use Promise.withResolvers, which Node added in
// 22. This defines the same function when it's missing; on Node 22+ it does nothing.
if (typeof Promise.withResolvers !== "function") {
  Promise.withResolvers = function withResolvers() {
    let resolve;
    let reject;
    const promise = new this((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
