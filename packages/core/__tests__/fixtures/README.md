# Test fixtures

The `*-key.pem` and `*-cert.pem` files are self-signed test certificates for
invented host names (`pinned.test` and `xn--bcher-kva.invented`). The network
tests use them to check TLS pinning and host-name handling. They are not real
credentials and grant access to nothing, so secret scanners can treat them as
false positives.
