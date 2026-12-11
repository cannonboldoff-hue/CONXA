from conxa_compile.recorder import host_view


class _Page:
    def __init__(self):
        self.scripts = []

    def add_init_script(self, s):
        self.scripts.append(s)


class _Ctx:
    def new_cdp_session(self, page):
        class S:
            def send(self, *a, **k): pass
            def detach(self): pass
        return S()


def test_local_storage_is_seeded_by_one_script_not_by_visiting_each_site():
    page = _Page()  # no goto(): a visit to a saved site would raise here
    state = {"cookies": [], "origins": [
        {"origin": "https://a.example", "localStorage": [{"name": "k", "value": "v"}]},
        {"origin": "https://b.example", "localStorage": []},
    ]}
    host_view.seed_storage_state(_Ctx(), page, state)
    assert len(page.scripts) == 1 and "https://a.example" in page.scripts[0] and "https://b.example" not in page.scripts[0]


def test_nothing_to_seed_adds_no_script():
    page = _Page()
    host_view.seed_storage_state(_Ctx(), page, {"cookies": [], "origins": []})
    assert page.scripts == []
