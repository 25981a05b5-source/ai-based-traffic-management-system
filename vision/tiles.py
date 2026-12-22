"""Repair the four quadrants in the Roboflow archive before feature extraction."""
from collections import defaultdict

import cv2
import numpy as np


def assemble(group, augmented):
    # Training tiles can be independently mirrored and exposure shifted.
    # Search possible 2x2 arrangements for the smallest sum of four seam costs.
    versions = [[im, im[::-1], im[:, ::-1], im[::-1, ::-1]] if augmented else [im] for im in group]
    small = [cv2.resize(cv2.medianBlur(im, 3), (48,48)).astype(np.float32) for row in versions for im in row]
    m = len(versions[0])
    a = np.stack(small)
    def distance(x, y):
        gap = x[:,None] - y[None,:]
        if augmented:
            gap -= .83 * gap.mean(axis=2, keepdims=True)
        dist = np.mean(np.abs(gap), axis=(2,3))
        dist[np.arange(len(a))[:,None]//m == np.arange(len(a))[None,:]//m] = 1e6
        return dist
    right = distance(a[:,:,-1],a[:,:,0])
    below = distance(a[:,-1],a[:,0])
    available = list(range(len(group)))
    while len(available) >= 4:
        ix = np.array([i*m+j for i in available for j in range(m)])
        diff = ix[:,None]//m != ix[None,:]//m
        best, chosen = np.inf, None
        for p in (ix[:m] if augmented else ix):
            # Opposite corners must be different source tiles too.
            cost = (right[p,ix][:,None,None] + below[p,ix][None,:,None]
                    + right[np.ix_(ix,ix)][None,:,:] + below[np.ix_(ix,ix)][:,None,:])
            cost[~diff,:] = 1e6
            cost[:,:,ix//m == p//m] = 1e6
            if cost.min() < best:
                best = cost.min()
                chosen = [p, *ix[list(np.unravel_index(cost.argmin(), cost.shape))]]
        out = [versions[k//m][k%m] for k in chosen]
        yield np.vstack((np.hstack(out[:2]),np.hstack(out[2:])))
        for k in chosen:
            available.remove(k//m)


def reconstruct(rows, augmented, fingerprints):
    # Keep memory bounded by processing one original filename at a time.
    from itertools import groupby
    for stem, batch in groupby(rows, key=lambda row: row[0].split(".rf.")[0]):
        families = defaultdict(list)
        seen = defaultdict(list)
        for key, label, image in batch:
            family = label, image.shape
            prints = list(fingerprints(image))
            if any((prints[0]^h).bit_count() <= 6 for h in seen[family]):
                continue
            families[family].append(image)
            seen[family].extend(prints)
        for (label, shape), group in families.items():
            # Exclude incomplete tile sets, rather than labeling a fragment.
            if len(group) < 4:
                continue
            for i, image in enumerate(assemble(group, augmented)):
                if shape[:2] == (320,320):
                    image = cv2.medianBlur(image, 3)
                yield f"{stem}.rf.{shape[0]}-{label}-{i}", label, image

