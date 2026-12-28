"""The Chat tab and the list and schedule commands live in their own mixins, and Backend has all three.
Tests that drive those commands use this one class."""

from handlers.lists_schedules import ListsSchedulesMixin
from handlers.my_workflows import MyWorkflowsMixin
from handlers.run_chat_flow import RunChatMixin


class MyWorkflows(MyWorkflowsMixin, RunChatMixin, ListsSchedulesMixin):
    pass
