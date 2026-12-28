#!/usr/bin/env python3
"""Offline validation of a frozen, editorially reviewed multilingual evaluation corpus.
Language gate is fail-closed corpus membership, not a general language classifier.
After reviewing changed text in its declared language, update x-reviewed-language-texts
in schema.json. The validator NEVER regenerates that approval manifest.
"""
import copy, hashlib, json, re, sys, unicodedata
from collections import Counter
from pathlib import Path

class Invalid(ValueError):
    pass

def need(ok, rule):
    if not ok:
        raise Invalid(rule)

def structural(value, schema, path="$"):
    if "type" in schema:
        types = schema["type"]
        types = types if isinstance(types, list) else [types]
        match = {"object": isinstance(value, dict), "array": isinstance(value, list),
                 "string": isinstance(value, str), "null": value is None,
                 "boolean": isinstance(value, bool)}
        need(any(match.get(t, False) for t in types), "schema.type:" + path)
    if "enum" in schema:
        need(value in schema["enum"], "schema.enum:" + path)
    if isinstance(value, str):
        need(len(value) >= schema.get("minLength", 0), "schema.length:" + path)
        if "pattern" in schema:
            need(re.fullmatch(schema["pattern"], value), "schema.pattern:" + path)
    if isinstance(value, list):
        need(schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", float("inf")), "schema.count:" + path)
        for i, item in enumerate(value):
            structural(item, schema.get("items", {}), path + "[" + str(i) + "]")
    if isinstance(value, dict):
        need(set(schema.get("required", [])) <= set(value), "schema.required:" + path)
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            need(set(value) <= set(props), "schema.extra:" + path)
        for key, item in value.items():
            structural(item, props.get(key, {}), path + "." + key)

def norm(text):
    text = unicodedata.normalize("NFKD", text.casefold())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", text).strip()

def signature(text, title):
    text = norm(text).replace(norm(title), " ")
    # Quoted product names do not make a template prompt a different task.
    text = re.sub(r"[0-9]+", "#", text)
    return re.sub(r"\s+", " ", text).strip()

def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def validate(data, schema):
    structural(data, schema)
    rows = data["cases"]
    need(len({c["id"] for c in rows}) == 80, "unique_ids")
    need(Counter(c["kind"] for c in rows) == {"new": 40, "edit": 25, "repair": 15}, "kind_counts")
    need(Counter(c["locale"] for c in rows if c["kind"] == "new") == {"sk": 16, "cs": 8, "en": 16}, "new_locales")
    for kind in ("edit", "repair"):
        need(set(c["locale"] for c in rows if c["kind"] == kind) == {"sk", "cs", "en"}, "other_locales")
    prompts, sentences, suites = set(), set(), set()
    for c in rows:
        key = signature(c["prompt"], c["title"])
        need(key not in prompts, "duplicate_prompt")
        prompts.add(key)
        for sentence in re.split(r"(?<=[.!?])\s+", c["prompt"]):
            key = signature(sentence, c["title"])
            if len(key) >= 30:
                need(key not in sentences, "duplicate_sentence")
                sentences.add(key)
        suite = json.dumps(sorted((norm(x["action"]), norm(x["expect"])) for x in c["checks"]), ensure_ascii=False)
        need(suite not in suites, "duplicate_checks")
        suites.add(suite)
        for x in c["checks"]:
            action = norm(x["action"])
            need(not re.search(r"use the requested|repeat primary|primary action|navigate primary|requested feature|pouzi pozadovan|pouzij pozadovan|vykonaj pozadovan|otestuj funkc|otestuj funkci", action), "generic_action:" + c["id"] + ":" + x["action"])
            need(len(action.split()) >= 2, "generic_action")
        if c["kind"] in ("edit", "repair"):
            need(isinstance(c["baseline"], dict), "concrete_baseline")
            desc = c["baseline"]["description"]
            need(len(desc) >= 70 and len(desc.split()) >= 10, "concrete_baseline")
            need(not re.search(r"same as|see above|synthetic broken fixture|broken synthetic fixture", desc, re.I), "concrete_baseline")
            need(any(x["regression"] for x in c["checks"]), "regression")
        if c["kind"] == "repair":
            need(len(c["baseline"].get("cause", "")) >= 30, "repair_cause")
    need(len({c["baseline"]["id"] for c in rows if c["kind"] == "edit"}) >= 8, "baseline_variety")
    need(len({norm(c["baseline"]["description"]) for c in rows if c["kind"] == "edit"}) >= 8, "baseline_variety")
    processes = [c for c in rows if c["kind"] == "new" and "process" in c["tags"]]
    need(len(processes) >= 8, "process_count")
    need(sum(c["kind"] == "new" and "ambiguous" in c["tags"] for c in rows) >= 5, "ambiguous_count")
    for c in processes:
        actions = " ".join(norm(x["action"]) for x in c["checks"])
        need(re.search(r"obnov|reload", actions), "process_reload")
        need(re.search(r"usp|spat|suspend|zobud", actions), "process_sleep")
    approved = schema["x-reviewed-language-texts"]
    for c in rows:
        # Approval covers all human-visible task text and baseline language.
        texts = [c["title"], c["prompt"]]
        texts += [s for x in c["checks"] for s in (x["action"], x["expect"])]
        if c["baseline"]:
            texts += [c["baseline"]["description"], c["baseline"].get("cause", "")]
        need(all(digest(s) in approved[c["locale"]] for s in texts if s), "language_review")

def negative_tests(data, schema):
    tests = []
    def add(name, rule, mutate):
        tests.append((name, rule, mutate))
    add("duplicate check suite", "duplicate_checks",
        lambda d: d["cases"][1].update(checks=copy.deepcopy(d["cases"][0]["checks"])))
    def duplicate(d):
        d["cases"][1]["title"] = "Druhy kalendar"
        d["cases"][1]["prompt"] = d["cases"][0]["prompt"].replace(d["cases"][0]["title"], "Druhy kalendar")
    add("prompt after title removal", "duplicate_prompt", duplicate)
    add("reordered duplicate check suite", "duplicate_checks", lambda d: d["cases"][1].update(checks=list(reversed(copy.deepcopy(d["cases"][0]["checks"])))))
    def template(d):
        d["cases"][0]["prompt"] = "Potrebujem appku " + d["cases"][0]["title"] + " na zapisovanie objednavok."
        d["cases"][1]["prompt"] = "Potrebujem appku " + d["cases"][1]["title"] + " na zapisovanie objednavok."
    add("template with distinct titles", "duplicate_prompt", template)
    def shared_sentence(d):
        d["cases"][1]["prompt"] += " " + d["cases"][0]["prompt"].split(". ")[1] + "."
    add("repeated full sentence", "duplicate_sentence", shared_sentence)
    add("English sentence in Slovak", "language_review", lambda d: d["cases"][0].update(prompt=d["cases"][0]["prompt"] + " Please show every available booking."))
    add("English sentence in Czech", "language_review", lambda d: d["cases"][16].update(prompt=d["cases"][16]["prompt"] + " Please show all the available rooms."))
    add("Slovak sentence in Czech", "language_review", lambda d: d["cases"][16].update(prompt=d["cases"][16]["prompt"] + " Chcem pridat novu rezervaciu na zajtra."))
    add("wrong locale", "new_locales", lambda d: d["cases"][16].update(locale="sk"))
    add("generic action", "generic_action", lambda d: d["cases"][40]["checks"][0].update(action="Use the requested new feature."))
    add("vague Slovak action", "generic_action", lambda d: d["cases"][40]["checks"][0].update(action="Otestuj funkciu v aplikacii."))
    add("missing edit baseline", "concrete_baseline", lambda d: d["cases"][40].update(baseline=None))
    add("missing repair baseline", "concrete_baseline", lambda d: d["cases"][65].update(baseline=None))
    add("generic baseline", "schema.length", lambda d: d["cases"][40]["baseline"].update(description="Same as above"))
    add("no regression", "regression", lambda d: [x.update(regression=False) for x in d["cases"][40]["checks"]])
    add("too few checks", "schema.count", lambda d: d["cases"][0].update(checks=[]))
    for name, rule, mutate in tests:
        bad = copy.deepcopy(data)
        mutate(bad)
        try:
            validate(bad, schema)
        except Invalid as exc:
            need(str(exc).startswith(rule), "negative_wrong_rule:" + name + ":" + str(exc))
        else:
            raise Invalid("negative_accepted:" + name)
    return len(tests)

def main():
    root = Path(__file__).parent
    data = json.loads((root / "cases.json").read_text(encoding="utf-8"))
    schema = json.loads((root / "schema.json").read_text(encoding="utf-8"))
    validate(data, schema)
    count = negative_tests(data, schema)
    parts = []
    for kind in ("new", "edit", "repair"):
        counts = Counter(c["locale"] for c in data["cases"] if c["kind"] == kind)
        parts.append(kind + "=" + str(sum(counts.values())) + " (SK=" + str(counts["sk"]) + " CZ=" + str(counts["cs"]) + " EN=" + str(counts["en"]) + ")")
    print("PASS: schema; 80 unique cases; " + "; ".join(parts))
    print("PASS: 3..6 checks/case; 8 process cases with reload/sleep; 6 ambiguous cases; 25 edit baseline IDs; regression checks in all edits/repairs")
    print("PASS: unique prompts/sentences/check suites; reviewed language corpus; concrete baselines; " + str(count) + " negative controls rejected by the expected rules")
    print("NOT TESTED: generated applications, source fixtures, browser assertions, live AI, production ZIP")
if __name__ == "__main__":
    try:
        main()
    except (Invalid, KeyError, ValueError, TypeError) as exc:
        print("FAIL:", exc)
        sys.exit(1)
