"""Statistics: own BM25, latent semantic space (TF-IDF + SVD), rank fusion, logistic-regression fallback."""
import math, re
from collections import Counter
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.decomposition import TruncatedSVD
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_union

def tok(t): return re.findall(r"[a-z0-9]+", t.lower())

def features():
    return make_union(TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True),
                      TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 4), sublinear_tf=True))

class Classifier:
    def __init__(self, texts, labels):
        self.vec = features()
        self.clf = LogisticRegression(C=8, max_iter=2000).fit(self.vec.fit_transform(texts), labels)
    def predict(self, text):
        p = self.clf.predict_proba(self.vec.transform([text]))[0]
        return sorted(zip(self.clf.classes_.tolist(), p.tolist()), key=lambda x: -x[1])

class Index:
    def __init__(self, docs):
        self.docs = docs
        texts = [d["normalised"] for d in docs] or ["empty"]
        self.tf = [Counter(tok(t)) for t in texts]
        self.len = np.array([sum(c.values()) for c in self.tf], float)
        self.avg = max(self.len.mean(), 1)
        self.post = {}
        for i, c in enumerate(self.tf):
            for w in c: self.post.setdefault(w, []).append(i)
        self.vec = features()
        X = self.vec.fit_transform(texts)
        k = max(2, min(64, X.shape[0] - 1, X.shape[1] - 1))
        self.svd = TruncatedSVD(k, random_state=7) if X.shape[0] > 2 else None
        Z = self.svd.fit_transform(X) if self.svd else np.zeros((len(texts), 2))
        self.Z = Z / np.maximum(np.linalg.norm(Z, axis=1, keepdims=True), 1e-9)
        # 2-D map for the galaxy view: PCA of the latent vectors
        C = self.Z - self.Z.mean(0)
        _, _, Vt = np.linalg.svd(C, full_matrices=False)
        self.mean, self.P = self.Z.mean(0), Vt[:2]
        self.xy = C @ self.P.T
        self.scale = float(np.abs(self.xy).max() or 1)

    def embed(self, text):
        if not self.svd: return np.zeros(2)
        z = self.svd.transform(self.vec.transform([text]))[0]
        return z / max(np.linalg.norm(z), 1e-9)

    def position(self, text):
        return ((self.embed(text) - self.mean) @ self.P.T / self.scale).tolist()

    def bm25(self, q, k1=1.5, b=.75):
        s = np.zeros(len(self.tf)); N = len(self.tf)
        for w in set(tok(q)):
            ids = self.post.get(w, [])
            if not ids: continue
            idf = math.log(1 + (N - len(ids) + .5) / (len(ids) + .5))
            for i in ids:
                f = self.tf[i][w]
                s[i] += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * self.len[i] / self.avg))
        return s

    def search(self, norm, codes=(), k=10, allowed=None):
        """Reciprocal-rank fusion of keyword, latent-meaning and fault-concept rankings: Σ w/(60+rank)."""
        if not self.docs: return []
        bm = self.bm25(norm); sem = self.Z @ self.embed(norm)
        ok = np.array([allowed is None or allowed(d) for d in self.docs])
        total = np.zeros(len(self.docs)); parts = {}
        for name, sc, w, floor in (("keyword", bm, 1.0, 0), ("meaning", sem, 1.0, .25)):
            order = [i for i in np.argsort(-sc) if ok[i] and sc[i] > floor][:200]
            for r, i in enumerate(order):
                total[i] += w / (61 + r); parts.setdefault(i, {})[name] = round(float(sc[i]), 3)
        if codes:
            for i, d in enumerate(self.docs):
                if ok[i] and set(codes) & set(d["codes"]):
                    total[i] += 2.0 / 61; parts.setdefault(i, {})["same fault"] = 1
        top = [i for i in np.argsort(-total) if total[i] > 0][:k]
        return [{**self.docs[i], "score": round(float(total[i]), 4), "why": parts.get(i, {})} for i in top]
